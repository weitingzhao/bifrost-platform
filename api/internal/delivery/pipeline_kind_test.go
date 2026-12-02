package delivery

import (
	"context"
	"errors"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"
)

// 决定 2026-12-01：Console 不按名字猜流水线。Every purpose label the cluster's
// Pipelines carried on 2026-12-01 (plus ci-tools-build, added in infra the
// same day), and the four Pipelines with none, each to its kind: a row
// dropped from purposeKinds or nameKinds, or a name rule out of order
// (bifrost-ci-cache-* before bifrost-ci-*), fails here.
func TestPipelineKindOfEveryClusterPipeline(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name, purpose     string
		kind, from, shown string
	}{
		{"bifrost-ci-engine", "ci", "ci", "label", "ci"},
		{"bifrost-ci-platform", "ci-gate", "ci", "label", "ci-gate"},
		{"bifrost-ci-frontend", "ci-gate", "ci", "label", "ci-gate"},
		{"bifrost-ci-python", "ci-gate", "ci", "label", "ci-gate"},
		{"bifrost-ci-cache-trim", "ci-cache", "other", "label", "ci-cache"},
		{"bifrost-land", "landing", "land", "label", "landing"},
		{"bifrost-deliver-platform", "platform-deliver", "deliver", "label", "platform-deliver"},
		{"bifrost-deliver-platform-prod", "platform-deliver-prod", "deliver", "label", "platform-deliver-prod"},
		{"bifrost-deliver-prod", "prod-deliver", "deliver", "label", "prod-deliver"},
		{"bifrost-deliver-stg", "stg-deliver", "deliver", "label", "stg-deliver"},
		{"bifrost-deliver-research", "deliver-research", "deliver", "label", "deliver-research"},
		{"bifrost-build-market-data", "plugin-build", "build", "label", "plugin-build"},
		{"bifrost-build-stg", "stg-build", "build", "label", "stg-build"},
		{"bifrost-build-research-dagster", "dagster-build", "build", "label", "dagster-build"},
		{"bifrost-build-pine", "pine-build", "build", "label", "pine-build"},
		{"bifrost-build-ci-infra-tools", "ci-tools-build", "build", "label", "ci-tools-build"},
		{"bifrost-cicd-smoke", "cicd-smoke", "other", "label", "cicd-smoke"},
		// No label: the name decides.
		{"bifrost-apply-manifest", "", "other", "name", ""},
		{"bifrost-build-ci-infra-tools", "", "build", "name", ""},
		{"bifrost-ci-finance", "", "ci", "name", ""},
		{"bifrost-ci-infra", "", "ci", "name", ""},
		{"bifrost-ci-cache-trim", "", "other", "name", ""},
		{"bifrost-land", "", "land", "name", ""},
		{"bifrost-landing-extra", "", "other", "name", ""},
		{"bifrost-deliver-stg", "", "deliver", "name", ""},
		// A label not in the table is other, its value shown, and the name
		// is not consulted.
		{"bifrost-ci-new", "nightly-audit", "other", "label", "nightly-audit"},
	}
	for _, c := range cases {
		labels := map[string]string{}
		if c.purpose != "" {
			labels[purposeLabel] = c.purpose
		}
		kind, from, purpose := pipelineKind(c.name, labels)
		if kind != c.kind || from != c.from || purpose != c.shown {
			t.Errorf("%s (purpose %q): got %s/%s/%q, want %s/%s/%q", c.name, c.purpose, kind, from, purpose, c.kind, c.from, c.shown)
		}
	}
}

func pipelineObject(name string, labels map[string]any, spec map[string]any) *unstructured.Unstructured {
	meta := map[string]any{"name": name, "namespace": "cicd"}
	if labels != nil {
		meta["labels"] = labels
	}
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1", "kind": "Pipeline", "metadata": meta, "spec": spec,
	}}
}

// 决定 2026-12-01：Console 不按名字猜流水线。The list route end to end: a CI
// Pipeline's repo label wins over the repository read from its spec, the
// land Pipeline carries what the bound reader reads of it, and a Pipeline
// with no label says its kind came from the name. Not parallel: it binds the
// package's landing reader.
func TestPipelinesCarryKindLandsAndRepoLabel(t *testing.T) {
	ciSpec := map[string]any{"tasks": []any{map[string]any{"name": "clone", "params": []any{
		map[string]any{"name": "url", "value": "http://gitea.cicd:3000/bifrost/bifrost-from-spec.git"},
		map[string]any{"name": "revision", "value": "$(params.revision)"},
	}}}}
	ci := pipelineObject("bifrost-ci-platform", map[string]any{purposeLabel: "ci-gate", repoLabel: "bifrost-platform"}, ciSpec)
	ciNoRepoLabel := pipelineObject("bifrost-ci-finance", nil, ciSpec)
	land := pipelineObject("bifrost-land", map[string]any{purposeLabel: "landing"}, map[string]any{})
	deliver := pipelineObject("bifrost-deliver-stg", map[string]any{purposeLabel: "stg-deliver", repoLabel: "bifrost-trade-api"}, ciSpec)
	dyn := dynfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(),
		map[schema.GroupVersionResource]string{pipelineGVR: "PipelineList", taskGVR: "TaskList"},
		ci, ciNoRepoLabel, land, deliver)

	var readOf string
	BindLandingRepos(func(pipe *unstructured.Unstructured) ([]LandedRepo, error) {
		readOf = pipe.GetName()
		return []LandedRepo{{Repo: "bifrost-platform", CIPipeline: "bifrost-ci-platform"}, {Repo: "bifrost-trade-infra", CIPipeline: "bifrost-ci-infra"}}, nil
	})
	t.Cleanup(func() { landingReposReader.Store(nil) })

	s := NewService(&config.ClusterEntry{ID: "test"})
	s.SetDynamicFactoryForTest(func() (dynamic.Interface, error) { return dyn, nil })
	resp := s.Pipelines(context.Background())
	byName := map[string]PipelineView{}
	for _, v := range resp.Pipelines {
		byName[v.Name] = v
	}
	if len(byName) != 4 {
		t.Fatalf("pipelines: %+v (%s)", resp.Pipelines, resp.Detail)
	}
	if v := byName["bifrost-ci-platform"]; v.Kind != "ci" || v.KindFrom != "label" || v.Purpose != "ci-gate" || v.RevisionRepo != "bifrost-platform" {
		t.Errorf("ci: %+v", v)
	}
	if v := byName["bifrost-ci-finance"]; v.Kind != "ci" || v.KindFrom != "name" || v.Purpose != "" || v.RevisionRepo != "bifrost-from-spec" {
		t.Errorf("ci without labels: %+v", v)
	}
	if v := byName["bifrost-land"]; v.Kind != "land" || readOf != "bifrost-land" || len(v.Lands) != 2 || v.Lands[1].CIPipeline != "bifrost-ci-infra" || v.LandsError != "" {
		t.Errorf("land: %+v (read %q)", v, readOf)
	}
	// The repo label is read only on CI Pipelines: a deliver Pipeline keeps
	// the repository its spec clones at the revision.
	if v := byName["bifrost-deliver-stg"]; v.Kind != "deliver" || v.RevisionRepo != "bifrost-from-spec" || v.Lands != nil {
		t.Errorf("deliver: %+v", v)
	}
}

// 决定 2026-12-01：Console 不按名字猜流水线。A land Pipeline whose table
// cannot be read, or with no reader bound, shows no lands and says why,
// rather than an empty list that reads as "lands nothing".
func TestLandPipelineSaysWhyLandsAreMissing(t *testing.T) {
	land := pipelineObject("bifrost-land", map[string]any{purposeLabel: "landing"}, map[string]any{})

	landingReposReader.Store(nil)
	var v PipelineView
	classifyPipeline(&v, land)
	if v.Lands != nil || v.LandsError != errLandsUnbound {
		t.Fatalf("unbound: %+v", v)
	}

	BindLandingRepos(func(*unstructured.Unstructured) ([]LandedRepo, error) {
		return nil, errors.New("bifrost-land declares LANDING_REPOS 0 times, not once")
	})
	t.Cleanup(func() { landingReposReader.Store(nil) })
	v = PipelineView{}
	classifyPipeline(&v, land)
	if v.Lands != nil || v.LandsError != "bifrost-land declares LANDING_REPOS 0 times, not once" {
		t.Fatalf("unread: %+v", v)
	}
}
