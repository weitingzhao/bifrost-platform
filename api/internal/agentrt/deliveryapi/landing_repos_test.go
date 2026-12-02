package deliveryapi

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// TD-600 (2026-12-01): the ready queue parsed LANDING_REPOS with a reader
// of its own, looser than the CI scorecard's, so one table could give two
// answers. It now reads the landing Pipeline through the port the server
// binds to the scorecard's reader; the table's shapes are tested there
// (ciscore landing_test.go). These cases hold the port: the object the
// cluster returns goes to the bound reader as it is, its error comes back,
// and nothing is read while the port is unbound.
func TestLandingReposFromClusterReadsThroughThePort(t *testing.T) {
	t.Cleanup(func() { landingTable.Store(nil) })
	pipe := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1", "kind": "Pipeline",
		"metadata": map[string]any{"name": deliveryview.LandPipeline, "namespace": "cicd"},
	}}
	dynCalls := 0
	dyn := func() (dynamic.Interface, error) {
		dynCalls++
		return dynfake.NewSimpleDynamicClient(runtime.NewScheme(), pipe), nil
	}
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	now := func() time.Time { return at }

	landingTable.Store(nil)
	if _, err := LandingReposFromCluster(dyn, func() string { return "cicd" }, now)(context.Background()); err == nil ||
		!strings.Contains(err.Error(), "BindLandingTable") || dynCalls != 0 {
		t.Fatalf("unbound: err %v, cluster reads %d", err, dynCalls)
	}

	var seen string
	BindLandingTable(func(p *unstructured.Unstructured) ([]deliveryview.LandingRepo, error) {
		seen = p.GetNamespace() + "/" + p.GetName()
		return []deliveryview.LandingRepo{{Name: "a-repo", CIPipeline: "ci-a"}}, nil
	})
	read := LandingReposFromCluster(dyn, func() string { return "cicd" }, now)
	got, err := read(context.Background())
	if err != nil || len(got) != 1 || got[0] != (deliveryview.LandingRepo{Name: "a-repo", CIPipeline: "ci-a"}) || seen != "cicd/"+deliveryview.LandPipeline {
		t.Fatalf("bound: %+v %v, reader saw %q", got, err, seen)
	}
	if _, err := read(context.Background()); err != nil || dynCalls != 1 {
		t.Fatalf("kept answer: err %v, cluster reads %d", err, dynCalls)
	}

	BindLandingTable(func(*unstructured.Unstructured) ([]deliveryview.LandingRepo, error) {
		return nil, errors.New("repository \"c-repo\" names no CI pipeline")
	})
	if got, err := LandingReposFromCluster(dyn, func() string { return "cicd" }, now)(context.Background()); err == nil || got != nil ||
		!strings.Contains(err.Error(), "c-repo") {
		t.Fatalf("refused table: %+v %v", got, err)
	}
}
