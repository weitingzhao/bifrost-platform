package cirunview

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"
	"k8s.io/client-go/rest"
	k8stesting "k8s.io/client-go/testing"
)

// Origin: 2026-11-15, the workers listed every unit TaskRun each 30 s in one
// unpaged call, each with the copy of its Task Tekton keeps in
// status.taskSpec, while they were being OOMKilled at 512Mi in STG. The list
// is paged and a listed run comes without that copy and without
// managedFields; labels, conditions and results are untouched.
func TestUnitTaskRunsArePagedAndSlim(t *testing.T) {
	t.Parallel()
	dyn := dynfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{taskRunGVR: "TaskRunList"})
	calls := 0
	dyn.PrependReactor("list", "taskruns", func(action k8stesting.Action) (bool, runtime.Object, error) {
		if got := action.(k8stesting.ListAction).GetListRestrictions().Labels.String(); got != "unit=yes" {
			t.Fatalf("selector %q", got)
		}
		page := &unstructured.UnstructuredList{}
		name := "first"
		if calls == 0 {
			page.SetContinue("next")
		} else {
			name = "second"
		}
		page.Items = []unstructured.Unstructured{{Object: map[string]any{
			"metadata": map[string]any{"name": name, "labels": map[string]any{"unit": "yes"},
				"managedFields": []any{map[string]any{"manager": "controller"}}},
			"status": map[string]any{
				"taskSpec":   map[string]any{"steps": []any{map[string]any{"name": "run", "script": "long"}}},
				"conditions": []any{map[string]any{"type": "Succeeded", "status": "True"}},
				"results":    []any{map[string]any{"name": "verdict", "value": "passed"}},
			},
		}}}
		calls++
		return true, page, nil
	})
	items, err := UnitTaskRuns(context.Background(), dyn, "cicd", "unit=yes", "")
	if err != nil || calls != 2 || len(items) != 2 || items[1].GetName() != "second" {
		t.Fatalf("items=%d calls=%d err=%v", len(items), calls, err)
	}
	for _, item := range items {
		if _, has, _ := unstructured.NestedFieldNoCopy(item.Object, "status", "taskSpec"); has {
			t.Fatalf("%s: the copied Task is still in the run", item.GetName())
		}
		if _, has, _ := unstructured.NestedFieldNoCopy(item.Object, "metadata", "managedFields"); has {
			t.Fatalf("%s: managedFields is still in the run", item.GetName())
		}
		conditions, _, _ := unstructured.NestedSlice(item.Object, "status", "conditions")
		results, _, _ := unstructured.NestedSlice(item.Object, "status", "results")
		if len(conditions) != 1 || len(results) != 1 || item.GetLabels()["unit"] != "yes" {
			t.Fatalf("%s: a field the loop reads is gone: %+v", item.GetName(), item.Object)
		}
	}
}

// Origin: 2026-12-03, PROD agentrt-unit-runs listed 5218 unit runs 100 at a
// time, 53 requests a list, about 1.8 requests a second against the
// client's rate limit. A list asks for unitListPage runs a request; the
// control is the same list of 1200 runs, which takes three requests at 500
// and would take twelve at 100.
func TestUnitTaskRunsReadLargePages(t *testing.T) {
	t.Parallel()
	const runs = 1200
	calls := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit != unitListPage {
			t.Errorf("limit %d, want %d", limit, unitListPage)
		}
		from, _ := strconv.Atoi(r.URL.Query().Get("continue"))
		calls++
		items := []any{}
		next := from
		for ; next < runs && next < from+limit; next++ {
			items = append(items, map[string]any{"apiVersion": "tekton.dev/v1", "kind": "TaskRun",
				"metadata": map[string]any{"name": fmt.Sprintf("run-%d", next)}})
		}
		meta := map[string]any{}
		if next < runs {
			meta["continue"] = strconv.Itoa(next)
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(map[string]any{"apiVersion": "tekton.dev/v1", "kind": "TaskRunList", "metadata": meta, "items": items})
	}))
	defer srv.Close()
	dyn, err := dynamic.NewForConfig(&rest.Config{Host: srv.URL})
	if err != nil {
		t.Fatal(err)
	}
	items, err := UnitTaskRuns(context.Background(), dyn, "cicd", "unit=yes", "")
	if err != nil || len(items) != runs {
		t.Fatalf("items=%d err=%v", len(items), err)
	}
	if want := (runs + unitListPage - 1) / unitListPage; calls != want || unitListPage != 500 {
		t.Fatalf("calls=%d want %d at a page of %d", calls, want, unitListPage)
	}
}
