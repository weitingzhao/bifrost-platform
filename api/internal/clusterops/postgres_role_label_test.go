package clusterops

import (
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// 2026-12-09 (6-compute/I65): CNPG moved the primary back to ubt-k3s-02 on
// 12-05, the node labels stayed the other way round, and CI runs went to the
// primary's node while keeping off the standby's.
func TestThePostgresRoleLabelFollowsThePrimary(t *testing.T) {
	for _, c := range []struct {
		name, current, target string
		want02, want04        string
	}{
		{"swapped: follows the primary", "bifrost-postgres-1", "bifrost-postgres-1", "primary", "standby"},
		{"already right: stays", "bifrost-postgres-3", "bifrost-postgres-3", "standby", "primary"},
		{"mid-switch: nothing changes", "bifrost-postgres-1", "bifrost-postgres-3", "standby", "primary"},
	} {
		t.Run(c.name, func(t *testing.T) {
			node := func(name, role string) *corev1.Node {
				return &corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: name, Labels: map[string]string{postgresRoleLabel: role}}}
			}
			pod := func(name, on string) *corev1.Pod {
				return &corev1.Pod{ObjectMeta: metav1.ObjectMeta{Name: name, Namespace: cluster.CNPGNamespace}, Spec: corev1.PodSpec{NodeName: on}, Status: corev1.PodStatus{Phase: corev1.PodRunning}}
			}
			cs := fake.NewSimpleClientset(node("ubt-k3s-02", "standby"), node("ubt-k3s-04", "primary"),
				pod("bifrost-postgres-1", "ubt-k3s-02"), pod("bifrost-postgres-3", "ubt-k3s-04"))
			db := &unstructured.Unstructured{Object: map[string]any{
				"apiVersion": cluster.CNPGClusterGVR.Group + "/" + cluster.CNPGClusterGVR.Version, "kind": "Cluster",
				"metadata": map[string]any{"name": cluster.CNPGClusterName, "namespace": cluster.CNPGNamespace},
				"status":   map[string]any{"currentPrimary": c.current, "targetPrimary": c.target},
			}}
			svc := cluster.NewService(nil)
			svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return cs, "fake", nil })
			svc.SetDynamicFactoryForTest(func() (dynamic.Interface, error) {
				return dynamicfake.NewSimpleDynamicClient(runtime.NewScheme(), db), nil
			})
			if err := syncPostgresRole(t.Context(), svc); err != nil {
				t.Fatal(err)
			}
			for name, want := range map[string]string{"ubt-k3s-02": c.want02, "ubt-k3s-04": c.want04} {
				n, _ := cs.CoreV1().Nodes().Get(t.Context(), name, metav1.GetOptions{})
				if got := n.Labels[postgresRoleLabel]; got != want {
					t.Errorf("%s = %q, want %q", name, got, want)
				}
			}
		})
	}
}
