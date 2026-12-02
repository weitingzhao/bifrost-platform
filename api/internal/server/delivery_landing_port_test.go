package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/delivery"
)

// 决定 2026-12-01：Console 不按名字猜流水线。The land Pipeline's lands on
// GET /delivery/pipelines (read here through the route's handler and its
// JSON) are read by verification's landing table (ciscore.LandingRepos),
// bound in this package's init: a LANDING_REPOS shaped like infra's
// pipeline-land.yaml on 2026-12-01 (extra keys per row) comes out as its
// three repositories, sorted, each with its CI pipeline. Unbound, the land
// row would carry lands_error and no lands.
func TestDeliveryPipelinesLandsReadThroughCiscore(t *testing.T) {
	table := `{
  "bifrost-platform": {"ci": {"pipeline": "bifrost-ci-platform", "params": {"base": ""}, "base_result": "base-commit"}, "merger": "gitea-merger", "rerun": "overlap"},
  "bifrost-trade-infra": {"ci": {"pipeline": "bifrost-ci-infra", "params": {"purpose": "push"}}, "merger": "gitea-merger"},
  "bifrost-engine": {"ci": {"pipeline": "bifrost-ci-engine", "params": {}}, "merger": "gitea-merger"}
}`
	land := &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1", "kind": "Pipeline",
		"metadata": map[string]any{"name": "bifrost-land", "namespace": "cicd", "labels": map[string]any{"bifrost.io/purpose": "landing"}},
		"spec": map[string]any{"tasks": []any{map[string]any{"name": "land", "taskSpec": map[string]any{"steps": []any{
			map[string]any{"name": "land", "env": []any{
				map[string]any{"name": "LANDING_REPOS", "value": table},
				map[string]any{"name": "REPO", "value": "$(params.repo)"},
			}},
		}}}}},
	}}
	dyn := dynfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(),
		map[schema.GroupVersionResource]string{
			{Group: "tekton.dev", Version: "v1", Resource: "pipelines"}: "PipelineList",
			{Group: "tekton.dev", Version: "v1", Resource: "tasks"}:     "TaskList",
		}, land)
	h := delivery.NewHandlerForTest(nil, nil)
	h.SetDynamicFactoryForTest(func() (dynamic.Interface, error) { return dyn, nil })

	rec := httptest.NewRecorder()
	h.HandlePipelines(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/pipelines", nil))
	// The route's JSON as a reader sees it.
	type landed struct {
		Repo       string `json:"repo"`
		CIPipeline string `json:"ci_pipeline"`
	}
	var resp struct {
		Detail    string `json:"detail"`
		Pipelines []struct {
			Kind       string   `json:"kind"`
			KindFrom   string   `json:"kind_from"`
			Lands      []landed `json:"lands"`
			LandsError string   `json:"lands_error"`
		} `json:"pipelines"`
	}
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatal(rec.Code, err)
	}
	if len(resp.Pipelines) != 1 {
		t.Fatalf("pipelines: %+v (%s)", resp.Pipelines, resp.Detail)
	}
	v := resp.Pipelines[0]
	want := []landed{
		{Repo: "bifrost-engine", CIPipeline: "bifrost-ci-engine"},
		{Repo: "bifrost-platform", CIPipeline: "bifrost-ci-platform"},
		{Repo: "bifrost-trade-infra", CIPipeline: "bifrost-ci-infra"},
	}
	if v.Kind != "land" || v.KindFrom != "label" || v.LandsError != "" || len(v.Lands) != len(want) {
		t.Fatalf("land: %+v", v)
	}
	for i := range want {
		if v.Lands[i] != want[i] {
			t.Errorf("lands[%d] = %+v, want %+v", i, v.Lands[i], want[i])
		}
	}
}
