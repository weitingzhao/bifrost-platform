package cluster

import (
	"sync"
	"sync/atomic"
	"testing"

	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

// 2026-12-02, STG: a cluster page's reads each listed every pod and node at
// once (4-7s each) and STG's API was OOMKilled. Eight concurrent and repeated
// reads now share one pod list and one node list within listTTL.
func TestClusterWideListsAreShared(t *testing.T) {
	cs := fake.NewSimpleClientset()
	var pods, nodes atomic.Int32
	cs.PrependReactor("list", "pods", func(k8stesting.Action) (bool, runtime.Object, error) { pods.Add(1); return false, nil, nil })
	cs.PrependReactor("list", "nodes", func(k8stesting.Action) (bool, runtime.Object, error) { nodes.Add(1); return false, nil, nil })
	svc := NewService(nil)
	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, err := svc.allPods(t.Context(), cs); err != nil {
				t.Error(err)
			}
			if _, err := svc.allNodes(t.Context(), cs); err != nil {
				t.Error(err)
			}
		}()
	}
	wg.Wait()
	if pods.Load() != 1 || nodes.Load() != 1 {
		t.Fatalf("listed pods %d times, nodes %d times; want 1 each", pods.Load(), nodes.Load())
	}
}
