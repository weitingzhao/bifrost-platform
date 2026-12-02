package ciscore

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	kyaml "k8s.io/apimachinery/pkg/util/yaml"
)

// Origin of every case in this file — 决定 2026-12-01：新仓库 CI 照模板生成（R0C）.
// The scorecard scored platform and infra from a list of its own while
// bifrost-engine landed through the same pipeline; it now scores what the
// landing pipeline's table lands.

func landPipe(values ...string) *unstructured.Unstructured {
	var env []any
	for _, v := range values {
		env = append(env, map[string]any{"name": landingReposEnv, "value": v})
	}
	env = append(env, map[string]any{"name": "REPO", "value": "$(params.repo)"})
	return &unstructured.Unstructured{Object: map[string]any{
		"metadata": map[string]any{"name": landPipeline},
		"spec": map[string]any{"tasks": []any{
			map[string]any{"name": "freeze-check"},
			map[string]any{"name": "land", "taskSpec": map[string]any{"steps": []any{map[string]any{"name": "land", "env": env}}}},
		}},
	}}
}

const threeLanding = `{"bifrost-trade-infra": {"ci": {"pipeline": "bifrost-ci-infra", "params": {"purpose": "push"}}},
 "bifrost-platform": {"ci": {"pipeline": "bifrost-ci-platform"}, "merger": "gitea-merger"},
 "bifrost-engine": {"ci": {"pipeline": "bifrost-ci-engine", "params": {}}}}`

func TestLandingReposReadsTheTable(t *testing.T) {
	got, err := LandingRepos(landPipe(threeLanding))
	if err != nil {
		t.Fatal(err)
	}
	want := []RepoPipeline{{"bifrost-engine", "bifrost-ci-engine"}, {"bifrost-platform", "bifrost-ci-platform"}, {"bifrost-trade-infra", "bifrost-ci-infra"}}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v", got, want)
		}
	}
}

// The table is read whole or not at all: a half-read list would drop a
// repository from the scorecard without saying so.
func TestLandingReposRefusesWhatItCannotPlace(t *testing.T) {
	cases := map[string]*unstructured.Unstructured{
		"no Pipeline":      nil,
		"no table":         landPipe(),
		"two tables":       landPipe(threeLanding, threeLanding),
		"not JSON":         landPipe("{"),
		"empty table":      landPipe("{}"),
		"a row without CI": landPipe(`{"bifrost-platform": {"ci": {"pipeline": "bifrost-ci-platform"}}, "bifrost-foo": {"merger": "gitea-merger"}}`),
		// TD-600 (2026-12-01): the ready queue's own reader listed these
		// rows with an empty pipeline; it now reads through this one. The
		// landing itself refuses a row whose ci is not an object.
		"an empty row":        landPipe(`{"bifrost-platform": {"ci": {"pipeline": "bifrost-ci-platform"}}, "bifrost-foo": {}}`),
		"a blank CI pipeline": landPipe(`{"bifrost-platform": {"ci": {"pipeline": " "}}}`),
		"a blank repository":  landPipe(`{"": {"ci": {"pipeline": "bifrost-ci-platform"}}}`),
	}
	for about, pipe := range cases {
		if got, err := LandingRepos(pipe); err == nil {
			t.Errorf("%s: read %v", about, got)
		}
	}
}

// infra's own landing pipeline, when the sibling checkout is there (CI clones
// it beside the platform).
func TestLandingReposReadsInfraLandingPipeline(t *testing.T) {
	_, file, _, _ := runtime.Caller(0)
	path := filepath.Join(filepath.Dir(file), "../../../../bifrost-trade-infra/k8s/cicd/tekton/pipeline-land.yaml")
	f, err := os.Open(path)
	if err != nil {
		t.Skipf("sibling infra checkout absent: %v", err)
	}
	defer f.Close()
	var obj map[string]any
	if err := kyaml.NewYAMLOrJSONDecoder(f, 4096).Decode(&obj); err != nil {
		t.Fatal(err)
	}
	got, err := LandingRepos(&unstructured.Unstructured{Object: obj})
	if err != nil {
		t.Fatal(err)
	}
	pipelines := map[string]string{}
	for _, r := range got {
		pipelines[r.Repo] = r.Pipeline
	}
	for _, r := range Repos {
		if pipelines[r.Repo] != r.Pipeline {
			t.Errorf("built-in %s/%s is not in the landing table %v", r.Repo, r.Pipeline, got)
		}
	}
	if pipelines["bifrost-engine"] != "bifrost-ci-engine" {
		t.Errorf("bifrost-engine is not scored: %v", got)
	}
}

func scoredPipelines(t *testing.T, pipeline func(context.Context, string) (*unstructured.Unstructured, error)) ([]string, Scorecard) {
	t.Helper()
	var asked []string
	src := Source{
		Runs: func(_ context.Context, p string) ([]unstructured.Unstructured, error) {
			asked = append(asked, p)
			return nil, nil
		},
		Tasks:       func(context.Context, string) ([]unstructured.Unstructured, error) { return nil, nil },
		Declaration: func(context.Context, string) Declaration { return Declaration{} },
		Cleanup:     func(context.Context) (time.Time, error) { return time.Time{}, nil },
		Pipeline:    pipeline,
	}
	out, err := ReadScorecard(context.Background(), src, ciScoreNow)
	if err != nil {
		t.Fatal(err)
	}
	return asked, out
}

func TestScorecardScoresWhatTheLandingPipelineLands(t *testing.T) {
	asked, out := scoredPipelines(t, func(_ context.Context, name string) (*unstructured.Unstructured, error) {
		if name != landPipeline {
			return nil, errors.New("asked for " + name)
		}
		return landPipe(threeLanding), nil
	})
	if strings.Join(asked, ",") != "bifrost-ci-engine,bifrost-ci-platform,bifrost-ci-infra,bifrost-land" {
		t.Fatalf("asked %v", asked)
	}
	if len(out.Repos) != 3 || out.Repos[0].Repo != "bifrost-engine" || out.Repos[0].Pipeline != "bifrost-ci-engine" {
		t.Fatalf("repos %+v", out.Repos)
	}
	if out.ReposFrom != "bifrost-land LANDING_REPOS" {
		t.Fatalf("repos_from %q", out.ReposFrom)
	}
}

// An unread landing pipeline keeps the page: the built-in pair, and the
// answer says why.
func TestScorecardFallsBackWithTheReason(t *testing.T) {
	asked, out := scoredPipelines(t, func(context.Context, string) (*unstructured.Unstructured, error) {
		return nil, errors.New("forbidden")
	})
	if strings.Join(asked, ",") != "bifrost-ci-platform,bifrost-ci-infra,bifrost-land" {
		t.Fatalf("asked %v", asked)
	}
	if !strings.HasPrefix(out.ReposFrom, "built-in: ") || !strings.Contains(out.ReposFrom, "forbidden") {
		t.Fatalf("repos_from %q", out.ReposFrom)
	}
	_, out = scoredPipelines(t, nil)
	if !strings.HasPrefix(out.ReposFrom, "built-in: ") || len(out.Repos) != len(Repos) {
		t.Fatalf("no reader: %q %+v", out.ReposFrom, out.Repos)
	}
}
