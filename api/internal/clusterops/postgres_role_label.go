package clusterops

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// postgresRoleLabel says which node runs the database primary. The CI
// triggers keep runs off it by this label (infra k8s/cicd/tekton), and nothing
// else moves it at a failover.
const (
	postgresRoleLabel      = NodeLabelPrefix + "postgres-role"
	postgresRolePrimary    = "primary"
	postgresRoleStandby    = "standby"
	postgresRoleSyncPeriod = 5 * time.Minute
)

func startPostgresRoleSync(ctx context.Context, c *cluster.Service) {
	safego.Go("cluster.postgresRoleSync", func() {
		ticker := time.NewTicker(postgresRoleSyncPeriod)
		defer ticker.Stop()
		for {
			if err := syncPostgresRole(ctx, c); err != nil {
				slog.Warn("postgres role label", "err", err)
			}
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
			}
		}
	})
}

// syncPostgresRole labels the node of CNPG's current primary "primary", and any
// other node labelled so "standby". While CNPG is switching (current and target
// differ) or the primary's pod has no node, it changes nothing.
func syncPostgresRole(ctx context.Context, c *cluster.Service) error {
	ctx, cancel := context.WithTimeout(kubemetrics.WithSite(ctx, "clusterops.postgres-role"), 30*time.Second)
	defer cancel()
	dyn, err := c.DynamicClient()
	if err != nil {
		return err
	}
	obj, err := dyn.Resource(cluster.CNPGClusterGVR).Namespace(cluster.CNPGNamespace).Get(ctx, cluster.CNPGClusterName, metav1.GetOptions{})
	if err != nil {
		return fmt.Errorf("read the CNPG cluster: %w", err)
	}
	current, _, _ := unstructured.NestedString(obj.Object, "status", "currentPrimary")
	target, _, _ := unstructured.NestedString(obj.Object, "status", "targetPrimary")
	if current == "" || current != target {
		return nil
	}
	clientset, _, err := c.KubernetesClient()
	if err != nil {
		return err
	}
	pod, err := clientset.CoreV1().Pods(cluster.CNPGNamespace).Get(ctx, current, metav1.GetOptions{})
	if err != nil {
		return fmt.Errorf("read the primary's pod: %w", err)
	}
	if pod.Spec.NodeName == "" || pod.Status.Phase != corev1.PodRunning {
		return nil
	}
	nodes, err := clientset.CoreV1().Nodes().List(ctx, metav1.ListOptions{LabelSelector: postgresRoleLabel + "=" + postgresRolePrimary})
	if err != nil {
		return fmt.Errorf("read the nodes: %w", err)
	}
	set := func(node, role string) error {
		resp, err := LabelNode(ctx, c, node, LabelNodeRequest{Set: map[string]string{postgresRoleLabel: role}})
		if err == nil && resp.Changed {
			slog.Info("postgres role label", "message", resp.Message)
		}
		return err
	}
	// The primary first: no moment without a node the triggers keep off.
	if err := set(pod.Spec.NodeName, postgresRolePrimary); err != nil {
		return err
	}
	for i := range nodes.Items {
		if n := nodes.Items[i].Name; n != pod.Spec.NodeName {
			if err := set(n, postgresRoleStandby); err != nil {
				return err
			}
		}
	}
	return nil
}
