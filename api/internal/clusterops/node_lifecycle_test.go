package clusterops

import (
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

func TestCordonNode(t *testing.T) {
	node := &corev1.Node{
		ObjectMeta: metav1.ObjectMeta{Name: "worker-1"},
		Spec:       corev1.NodeSpec{Unschedulable: false},
		Status: corev1.NodeStatus{
			Conditions: []corev1.NodeCondition{{
				Type:   corev1.NodeReady,
				Status: corev1.ConditionTrue,
			}},
		},
	}
	clientset := fake.NewSimpleClientset(node)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := CordonNode(t.Context(), svc, "worker-1")
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || !resp.Changed || resp.Action != "cluster.node.cordon" {
		t.Fatalf("unexpected response: %+v", resp)
	}

	updated, _ := clientset.CoreV1().Nodes().Get(t.Context(), "worker-1", metav1.GetOptions{})
	if !updated.Spec.Unschedulable {
		t.Fatal("expected node cordoned")
	}
}

func TestUncordonNode(t *testing.T) {
	node := &corev1.Node{
		ObjectMeta: metav1.ObjectMeta{Name: "worker-1"},
		Spec:       corev1.NodeSpec{Unschedulable: true},
	}
	clientset := fake.NewSimpleClientset(node)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := UncordonNode(t.Context(), svc, "worker-1")
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || !resp.Changed {
		t.Fatalf("unexpected response: %+v", resp)
	}

	updated, _ := clientset.CoreV1().Nodes().Get(t.Context(), "worker-1", metav1.GetOptions{})
	if updated.Spec.Unschedulable {
		t.Fatal("expected node uncordoned")
	}
}
