package computenodes

import (
	"context"
	"fmt"
	"log"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/utils/ptr"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

const (
	// deadNodeAfter is how long a node has to be not Ready before its CI pods
	// are let go. A kubelet that restarts comes back well inside it.
	deadNodeAfter = 10 * time.Minute
	// deadNodeNamespace is the only namespace the reclaimer touches.
	deadNodeNamespace = "cicd"
	// deadNodeMaxPerRound bounds one round's deletes.
	deadNodeMaxPerRound = 50
	// DeadNodeInterval is how often the workers role runs a round.
	DeadNodeInterval = time.Minute
)

// DeadNodeReclaimer lets go of the CI pods held by a node that stopped
// answering. A pod on such a node stays Terminating until its kubelet answers,
// so the TaskRun waits for its own timeout and every run queued behind it
// waits too. Deleting with no grace period releases the pod object; the
// TaskRun then fails and its pipeline can be run again.
//
// It deletes only in cicd, and only pods Tekton made: pods owned by a TaskRun
// and the affinity-assistant pods that pin a run's workspace. It never deletes
// anything holding data, any service's pod, or any pod on a Ready node.
type DeadNodeReclaimer struct {
	client kubernetes.Interface
	now    func() time.Time
	logf   func(string, ...any)
}

// NewDeadNodeReclaimer builds a reclaimer on a Kubernetes client.
func NewDeadNodeReclaimer(client kubernetes.Interface) *DeadNodeReclaimer {
	return &DeadNodeReclaimer{client: client, now: time.Now, logf: log.Printf}
}

// Start runs a round every interval until ctx ends. A panic in one round
// costs that round, not the loop.
func (r *DeadNodeReclaimer) Start(ctx context.Context, interval time.Duration) {
	safego.Go("compute-dead-node-reclaim", func() {
		t := time.NewTicker(interval)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				safego.Do("compute-dead-node-reclaim-round", func() {
					if _, err := r.Round(ctx); err != nil {
						r.logf("compute: dead-node reclaim: %v", err)
					}
				})
			}
		}
	})
}

// StartDeadNodeReclaim starts the reclaimer in the workers role on the
// cluster's client. With no client (a local run) it does not start.
func StartDeadNodeReclaim(ctx context.Context, client func() (kubernetes.Interface, string, error)) {
	c, _, err := client()
	if err != nil {
		log.Printf("compute: dead-node reclaim not started: %v", err)
		return
	}
	NewDeadNodeReclaimer(c).Start(ctx, DeadNodeInterval)
}

// Round deletes the CI pods on nodes that have been not Ready for at least
// deadNodeAfter and returns how many it deleted.
func (r *DeadNodeReclaimer) Round(ctx context.Context) (int, error) {
	nodes, err := r.client.CoreV1().Nodes().List(ctx, metav1.ListOptions{})
	if err != nil {
		return 0, fmt.Errorf("list nodes: %w", err)
	}
	dead := map[string]time.Duration{}
	for i := range nodes.Items {
		if since, ok := notReadyFor(&nodes.Items[i], r.now()); ok && since >= deadNodeAfter {
			dead[nodes.Items[i].Name] = since
		}
	}
	if len(dead) == 0 {
		return 0, nil
	}
	pods, err := r.client.CoreV1().Pods(deadNodeNamespace).List(ctx, metav1.ListOptions{})
	if err != nil {
		return 0, fmt.Errorf("list %s pods: %w", deadNodeNamespace, err)
	}
	deleted := 0
	for i := range pods.Items {
		p := &pods.Items[i]
		since, onDead := dead[p.Spec.NodeName]
		if !onDead || !madeByTekton(p) {
			continue
		}
		if deleted >= deadNodeMaxPerRound {
			break
		}
		err := r.client.CoreV1().Pods(p.Namespace).Delete(ctx, p.Name, metav1.DeleteOptions{GracePeriodSeconds: ptr.To[int64](0)})
		if err != nil {
			r.logf("compute: dead-node reclaim: delete %s/%s on %s: %v", p.Namespace, p.Name, p.Spec.NodeName, err)
			continue
		}
		deleted++
		r.logf("compute: dead-node reclaim: deleted %s/%s on %s (not Ready for %s)", p.Namespace, p.Name, p.Spec.NodeName, since.Round(time.Second))
	}
	return deleted, nil
}

// notReadyFor says whether a node's Ready condition is not True, and since when.
// A node with no Ready condition yet is left alone.
func notReadyFor(n *corev1.Node, now time.Time) (time.Duration, bool) {
	for _, c := range n.Status.Conditions {
		if c.Type != corev1.NodeReady {
			continue
		}
		if c.Status == corev1.ConditionTrue || c.LastTransitionTime.IsZero() {
			return 0, false
		}
		return now.Sub(c.LastTransitionTime.Time), true
	}
	return 0, false
}

// madeByTekton is true for a pod a TaskRun owns, and for the affinity
// assistant Tekton runs to pin a run's workspace to one node.
func madeByTekton(p *corev1.Pod) bool {
	for _, o := range p.OwnerReferences {
		if o.Kind == "TaskRun" {
			return true
		}
	}
	return p.Labels["app.kubernetes.io/component"] == "affinity-assistant"
}
