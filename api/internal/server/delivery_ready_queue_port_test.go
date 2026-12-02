package server

import (
	"context"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// readyQueueRepos is the ready queue's read of a cluster whose landing
// Pipeline carries table, through the port this package's init binds.
func readyQueueRepos(table string) ([]deliveryview.LandingRepo, error) {
	pipe := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1", "kind": "Pipeline",
		"metadata": map[string]any{"name": deliveryview.LandPipeline, "namespace": "cicd"},
		"spec": map[string]any{"tasks": []any{map[string]any{"name": "land", "taskSpec": map[string]any{"steps": []any{
			map[string]any{"name": "land", "env": []any{
				map[string]any{"name": "LANDING_REPOS", "value": table},
				map[string]any{"name": "REPO", "value": "$(params.repo)"},
			}},
		}}}}},
	}}
	dyn := func() (dynamic.Interface, error) {
		return dynfake.NewSimpleDynamicClient(runtime.NewScheme(), pipe), nil
	}
	return deliveryapi.LandingReposFromCluster(dyn, func() string { return "cicd" }, time.Now)(context.Background())
}

// TD-600 (2026-12-01): the ready queue and the CI scorecard read
// LANDING_REPOS with two parsers. The ready queue's port is bound to the
// scorecard's reader (ciscore.LandingRepos, as GET /delivery/pipelines'
// lands are, delivery_landing_port_test.go): it reads the same rows, in
// delivery's words, and refuses what the scorecard refuses, a row naming no
// CI pipeline among them (the old ready queue reader listed it with an empty
// pipeline).
func TestReadyQueueLandingTableIsTheScorecardReader(t *testing.T) {
	got, err := readyQueueRepos(`{"b-repo": {"ci": {"pipeline": "ci-b"}, "merger": "m"}, "a-repo": {"ci": {"pipeline": "ci-a", "params": {}}}}`)
	if err != nil || len(got) != 2 || got[0] != (deliveryview.LandingRepo{Name: "a-repo", CIPipeline: "ci-a"}) ||
		got[1] != (deliveryview.LandingRepo{Name: "b-repo", CIPipeline: "ci-b"}) {
		t.Fatalf("%+v %v", got, err)
	}
	for about, table := range map[string]string{
		"a row naming no CI pipeline": `{"a-repo": {"ci": {"pipeline": "ci-a"}}, "c-repo": {}}`,
		"an empty table":              `{}`,
		"not JSON":                    `{`,
	} {
		if got, err := readyQueueRepos(table); err == nil {
			t.Errorf("%s: read %+v", about, got)
		}
	}
}
