package computenodes

import (
	"context"
	"sort"
	"testing"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes/fake"
)

func deadNodeTestNode(name string, ready corev1.ConditionStatus, since time.Time) *corev1.Node {
	return &corev1.Node{
		ObjectMeta: metav1.ObjectMeta{Name: name},
		Status: corev1.NodeStatus{Conditions: []corev1.NodeCondition{{
			Type: corev1.NodeReady, Status: ready, LastTransitionTime: metav1.NewTime(since),
		}}},
	}
}

func deadNodeTestPod(ns, name, node, ownerKind string, labels map[string]string) *corev1.Pod {
	p := &corev1.Pod{
		ObjectMeta: metav1.ObjectMeta{Namespace: ns, Name: name, Labels: labels},
		Spec:       corev1.PodSpec{NodeName: node},
	}
	if ownerKind != "" {
		p.OwnerReferences = []metav1.OwnerReference{{Kind: ownerKind, Name: name + "-owner"}}
	}
	return p
}

// 2026-12-02: ubt-k3s-08 stopped answering at 10:11 CST; the land pods on it
// stayed Terminating and the infra and platform landing queues waited on them
// for an hour, until the node was rebooted by hand.
func TestDeadNodeReclaimerLetsGoOfCIPodsOnlyOnALongDeadNode(t *testing.T) {
	now := time.Date(2026, 12, 2, 17, 0, 0, 0, time.UTC)
	client := fake.NewSimpleClientset(
		deadNodeTestNode("ubt-k3s-08", corev1.ConditionUnknown, now.Add(-45*time.Minute)),
		deadNodeTestNode("ubt-k3s-07", corev1.ConditionUnknown, now.Add(-3*time.Minute)), // a kubelet restart, too soon
		deadNodeTestNode("ubt-k3s-06", corev1.ConditionTrue, now.Add(-48*time.Hour)),
		deadNodeTestPod("cicd", "land-456fj-land-pod", "ubt-k3s-08", "TaskRun", nil),
		deadNodeTestPod("cicd", "affinity-assistant-15e06efef4-0", "ubt-k3s-08", "StatefulSet", map[string]string{"app.kubernetes.io/component": "affinity-assistant"}),
		deadNodeTestPod("cicd", "el-gitea-listener-abc", "ubt-k3s-08", "ReplicaSet", nil), // a service, not a run
		deadNodeTestPod("data", "nats-0", "ubt-k3s-08", "StatefulSet", nil),               // holds data: never
		deadNodeTestPod("bifrost-prod", "api-market-x", "ubt-k3s-08", "TaskRun", nil),     // outside cicd: never
		deadNodeTestPod("cicd", "ci-platform-x-test-pod", "ubt-k3s-07", "TaskRun", nil),
		deadNodeTestPod("cicd", "ci-platform-y-test-pod", "ubt-k3s-06", "TaskRun", nil),
	)
	r := NewDeadNodeReclaimer(client)
	r.now = func() time.Time { return now }
	r.logf = func(string, ...any) {}

	n, err := r.Round(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("deleted %d, want 2", n)
	}
	left := map[string][]string{}
	for _, ns := range []string{"cicd", "data", "bifrost-prod"} {
		pods, _ := client.CoreV1().Pods(ns).List(context.Background(), metav1.ListOptions{})
		for _, p := range pods.Items {
			left[ns] = append(left[ns], p.Name)
		}
		sort.Strings(left[ns])
	}
	want := map[string][]string{
		"cicd":         {"ci-platform-x-test-pod", "ci-platform-y-test-pod", "el-gitea-listener-abc"},
		"data":         {"nats-0"},
		"bifrost-prod": {"api-market-x"},
	}
	for ns, names := range want {
		if len(left[ns]) != len(names) {
			t.Fatalf("%s left %v, want %v", ns, left[ns], names)
		}
		for i := range names {
			if left[ns][i] != names[i] {
				t.Fatalf("%s left %v, want %v", ns, left[ns], names)
			}
		}
	}
}

// Positive control for the test above: with every node Ready nothing is deleted.
func TestDeadNodeReclaimerLeavesReadyNodesAlone(t *testing.T) {
	now := time.Date(2026, 12, 2, 17, 0, 0, 0, time.UTC)
	client := fake.NewSimpleClientset(
		deadNodeTestNode("ubt-k3s-08", corev1.ConditionTrue, now.Add(-45*time.Minute)),
		deadNodeTestPod("cicd", "land-456fj-land-pod", "ubt-k3s-08", "TaskRun", nil),
	)
	r := NewDeadNodeReclaimer(client)
	r.now = func() time.Time { return now }
	r.logf = func(string, ...any) {}
	if n, err := r.Round(context.Background()); err != nil || n != 0 {
		t.Fatalf("deleted %d (err %v), want 0", n, err)
	}
}
