package clusterops

import (
	"errors"
	"testing"

	corev1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// 2026-12-01, #839: swapping bifrost.io/postgres-role between two nodes after
// a CNPG failover took a tier-D card. label_node does it in a call and hands
// back the old values, so the same call with Before undoes it.
func TestLabelNodeChangesOnlyItsPrefixAndReturnsTheOldValues(t *testing.T) {
	node := &corev1.Node{ObjectMeta: metav1.ObjectMeta{Name: "n1", Labels: map[string]string{
		"bifrost.io/postgres-role": "replica", "bifrost.io/gone": "x", "node-role": "postgres",
	}}}
	cs := fake.NewSimpleClientset(node)
	svc := cluster.NewService(nil)
	svc.SetClientFactoryForTest(func() (kubernetes.Interface, string, error) { return cs, "fake", nil })

	resp, err := LabelNode(t.Context(), svc, "n1", LabelNodeRequest{
		Set: map[string]string{"bifrost.io/postgres-role": "primary"}, Remove: []string{"bifrost.io/gone"},
	})
	if err != nil || !resp.OK || !resp.Changed {
		t.Fatalf("resp %+v, err %v", resp, err)
	}
	if b := resp.Before["bifrost.io/postgres-role"]; b == nil || *b != "replica" {
		t.Fatalf("before = %v", resp.Before)
	}
	if resp.After["bifrost.io/gone"] != nil || resp.Before["bifrost.io/gone"] == nil {
		t.Fatalf("removed key: before %v after %v", resp.Before, resp.After)
	}
	got, _ := cs.CoreV1().Nodes().Get(t.Context(), "n1", metav1.GetOptions{})
	if got.Labels["bifrost.io/postgres-role"] != "primary" || got.Labels["node-role"] != "postgres" {
		t.Fatalf("labels = %v", got.Labels)
	}
	if _, ok := got.Labels["bifrost.io/gone"]; ok {
		t.Fatalf("bifrost.io/gone still there: %v", got.Labels)
	}

	// Asking again changes nothing.
	again, err := LabelNode(t.Context(), svc, "n1", LabelNodeRequest{Set: map[string]string{"bifrost.io/postgres-role": "primary"}})
	if err != nil || again.Changed {
		t.Fatalf("repeat: %+v %v", again, err)
	}
}

// The refusals: labels outside bifrost.io/ (node-role is what CNPG reads),
// malformed values, a key both set and removed, an empty request. The first
// case is the positive control.
func TestLabelNodeRefusesWhatItMustNotTouch(t *testing.T) {
	for _, c := range []struct {
		req  LabelNodeRequest
		fail bool
	}{
		{LabelNodeRequest{Set: map[string]string{"bifrost.io/a": "b"}}, false},
		{LabelNodeRequest{Set: map[string]string{"node-role": "postgres"}}, true},
		{LabelNodeRequest{Remove: []string{"node-role.kubernetes.io/master"}}, true},
		{LabelNodeRequest{Set: map[string]string{"kubernetes.io/hostname": "x"}}, true},
		{LabelNodeRequest{Set: map[string]string{"bifrost.io/a": "not a value!"}}, true},
		{LabelNodeRequest{Set: map[string]string{"bifrost.io/a": "b"}, Remove: []string{"bifrost.io/a"}}, true},
		{LabelNodeRequest{}, true},
	} {
		err := c.req.Validate()
		if c.fail != (err != nil) || (err != nil && !errors.Is(err, ErrBadNodeLabel)) {
			t.Errorf("%+v: err %v, want fail %v", c.req, err, c.fail)
		}
	}
}
