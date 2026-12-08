package clusterops

import (
	"errors"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// Moved from cluster/probe_test.go on 2026-12-08 with the action they test.

func TestEnsureBifrostNamespacesCreatesMissing(t *testing.T) {
	clientset := fake.NewSimpleClientset()
	entry := &config.ClusterEntry{
		ID:                "test",
		BifrostNamespaces: []string{"bifrost", "cicd"},
	}
	svc := cluster.NewService(entry)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) {
		return clientset, "fake", nil
	})

	resp, err := EnsureBifrostNamespaces(t.Context(), svc, entry.BifrostNamespaces)
	if err != nil {
		t.Fatal(err)
	}
	if !resp.OK || !resp.Changed {
		t.Fatalf("unexpected response: %+v", resp)
	}
	for _, ns := range entry.BifrostNamespaces {
		if _, getErr := clientset.CoreV1().Namespaces().Get(t.Context(), ns, metav1.GetOptions{}); getErr != nil {
			t.Fatalf("namespace %s not created: %v", ns, err)
		}
	}

	resp, err = EnsureBifrostNamespaces(t.Context(), svc, entry.BifrostNamespaces)
	if err != nil {
		t.Fatal(err)
	}
	if resp.Changed {
		t.Fatalf("second ensure should be idempotent: %+v", resp)
	}
}

// 2026-11-16: PROD's bifrost_namespaces lists bifrost and data-warehouse, which
// do not exist and nobody uses; card #585 would have created them along with
// bifrost-bus. Only the named ones are created, and a name outside the config,
// or no name at all, is refused before the cluster is touched.
func TestEnsureBifrostNamespacesCreatesOnlyTheNamedOnes(t *testing.T) {
	clientset := fake.NewSimpleClientset()
	entry := &config.ClusterEntry{ID: "test", BifrostNamespaces: []string{"bifrost", "bifrost-bus", "data-warehouse"}}
	svc := cluster.NewService(entry)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return clientset, "fake", nil })

	for _, bad := range [][]string{nil, {""}, {"kube-system"}, {"bifrost-bus", "default"}} {
		if _, err := EnsureBifrostNamespaces(t.Context(), svc, bad); !errors.Is(err, ErrNamespaceSelection) {
			t.Fatalf("names %q: err = %v, want ErrNamespaceSelection", bad, err)
		}
	}
	if list, _ := clientset.CoreV1().Namespaces().List(t.Context(), metav1.ListOptions{}); len(list.Items) != 0 {
		t.Fatalf("refused calls created %d namespaces", len(list.Items))
	}

	resp, err := EnsureBifrostNamespaces(t.Context(), svc, []string{"bifrost-bus"})
	if err != nil || !resp.Changed {
		t.Fatalf("resp=%+v err=%v", resp, err)
	}
	list, _ := clientset.CoreV1().Namespaces().List(t.Context(), metav1.ListOptions{})
	if len(list.Items) != 1 || list.Items[0].Name != "bifrost-bus" {
		t.Fatalf("namespaces = %+v, want only bifrost-bus", list.Items)
	}
}
