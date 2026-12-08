package delivery

import (
	"reflect"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// question:296 (6-compute/I52): the k3s restart waits on these runs.
func TestLandOrDeliverInFlight(t *testing.T) {
	t.Parallel()
	run := func(name, pipeline string, labels map[string]any, status map[string]any) unstructured.Unstructured {
		meta := map[string]any{"name": name}
		if labels != nil {
			meta["labels"] = labels
		}
		obj := map[string]any{"metadata": meta, "spec": map[string]any{"pipelineRef": map[string]any{"name": pipeline}}}
		if status != nil {
			obj["status"] = status
		}
		return unstructured.Unstructured{Object: obj}
	}
	done := map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": "True"}}}
	running := map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": "Unknown"}}}
	runs := []unstructured.Unstructured{
		run("land-a", "bifrost-land", nil, running),
		run("land-done", "bifrost-land", nil, done),
		run("deliver-b", "bifrost-deliver-platform", nil, nil),
		run("ci-c", "bifrost-ci-platform", nil, running),
		run("purpose-d", "renamed", map[string]any{"bifrost.io/purpose": "stg-deliver"}, running),
		run("label-e", "", map[string]any{"tekton.dev/pipeline": "bifrost-land"}, running),
		run("build-f", "bifrost-build-x", nil, running),
	}
	got := landOrDeliverInFlight(runs)
	want := []string{"deliver-b (bifrost-deliver-platform)", "label-e (bifrost-land)", "land-a (bifrost-land)", "purpose-d (renamed)"}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %v, want %v", got, want)
	}
}
