package delivery

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"slices"
	"sort"
	"strings"
	"testing"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	dynfake "k8s.io/client-go/dynamic/fake"
)

// The request order and refusal of the non-platform ref checks, frozen from
// main 26a10b5. The repositories are what each run's Pipeline clones; socket
// retired, and ref checks read the cluster's clones, not a table (hardcode scan
// item 30): a Pipeline that clones nothing is not checked.
func TestNonPlatformRefChecksMatchMain(t *testing.T) {
	assertJSONEqual(t, sortedKeysStringMap(pipelineRepoRefParams), []string{"bifrost-deliver-platform", "bifrost-deliver-platform-prod"})
	names := map[string]bool{"unknown": true, "bifrost-smoke": true, "bifrost-clone-frontend-smoke": true}
	for name := range baselinePipelines(t) {
		names[name] = true
	}
	for name := range mainKanikoNames {
		names[name] = true
	}
	names["bifrost-ci-platform"] = true
	names["bifrost-ci-frontend"] = true
	delete(names, "bifrost-ci-python")
	for _, repo := range pythonCIRepos {
		names["bifrost-ci-python/"+repo] = true
	}
	for call := range names {
		name, ciRepo, _ := strings.Cut(call, "/")
		if isPlatformDelivery(name) || isInfraPipeline(name) {
			// Infra did not exist in this baseline; infra_run_test pins its refs.
			continue
		}
		repos := fixtureClones[name]
		if isCIPipeline(name) {
			switch name {
			case "bifrost-ci-platform":
				ciRepo = "bifrost-platform"
			case "bifrost-ci-frontend":
				ciRepo = "bifrost-trade-frontend"
			}
			repos = []string{ciRepo}
		}
		for _, mode := range []string{"branch", "tag", "commit", "missing", "unknown", "partial", "infra unknown", "commit error", "SHA branch"} {
			t.Run(call+"/"+mode, func(t *testing.T) {
				revision := "main"
				if isCIPipeline(name) || requiresFullSHA(name) || mode == "commit" || mode == "commit error" || mode == "SHA branch" {
					revision = factSHA1
				}
				refs := map[string]string{}
				for _, repo := range repos {
					refs[repo] = revision
				}
				s, dyn, _ := pinnedService(t, name, refs, nil, "")
				if !isCIPipeline(name) {
					cloningPipelineIn(t, dyn, name, repos...)
				}
				paths := []string{}
				s.httpClient = &http.Client{Transport: contractTransport(func(r *http.Request) (*http.Response, error) {
					paths = append(paths, r.Method+" "+r.URL.Path)
					code, body := http.StatusOK, "[]"
					switch {
					case mode == "unknown" || (mode == "infra unknown" && strings.Contains(r.URL.Path, "/bifrost-trade-infra/")):
						code = http.StatusInternalServerError
					case mode == "partial" && strings.HasSuffix(r.URL.Path, "/tags"):
						code = http.StatusInternalServerError
					case strings.HasSuffix(r.URL.Path, "/branches") && (mode == "branch" || mode == "SHA branch"):
						body = fmt.Sprintf(`[{"name":%q,"commit":{"id":%q}}]`, revision, factSHA2)
					case strings.HasSuffix(r.URL.Path, "/tags") && mode == "tag":
						body = fmt.Sprintf(`[{"name":%q,"commit":{"sha":%q}}]`, revision, factSHA2)
					case strings.Contains(r.URL.Path, "/git/commits/"):
						code = http.StatusNotFound
						if mode == "commit" {
							code, body = http.StatusOK, `{"sha":"`+revision+`"}`
						}
						if mode == "commit error" {
							code = http.StatusInternalServerError
						}
					}
					return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}, Request: r}, nil
				})}
				// main probes the top-level ref before merging params.revision. Include
				// every declared per-repo pin to detect accidentally consuming any of them.
				extra := map[string]string{}
				pipe := baselinePipelines(t)[name]
				if pipe != nil && !isCIPipeline(name) {
					for key := range declaredPipelineParams(pipe) {
						if callerMayOverride(key) {
							extra[key] = factSHA2
						}
					}
				}
				if name == "bifrost-ci-python" {
					extra["repo"] = ciRepo
				}
				resp, _, err := s.StartPipelineRun(context.Background(), name, revision, "", "tester", extra)
				expectedPaths := []string{}
				for _, repo := range repos {
					base := "GET /api/v1/repos/bifrost/" + repo
					expectedPaths = append(expectedPaths, base+"/branches")
					if mode == "branch" || mode == "SHA branch" {
						continue
					}
					expectedPaths = append(expectedPaths, base+"/tags")
					if mode != "tag" && callerParamSHA.MatchString(revision) {
						expectedPaths = append(expectedPaths, base+"/git/commits/"+revision)
					}
				}
				assertJSONEqual(t, paths, expectedPaths)
				refused := mode == "missing" || mode == "commit error" || (mode == "infra unknown" && !slices.Contains(repos, "bifrost-trade-infra"))
				if len(repos) > 0 && refused {
					missing := append([]string{}, repos...)
					sort.Strings(missing)
					want := fmt.Sprintf("revision %q is missing in: %s — create the same branch/tag in those repos (or deploy a ref present in all)", revision, strings.Join(missing, ", "))
					if isCIPipeline(name) {
						want = fmt.Sprintf("revision %q is missing in: %s — sync this repository's mirror (or, where Gitea is its primary, push it there) before starting CI", revision, ciRepo)
					}
					if err == nil || resp.OK || resp.Changed || resp.Message != want {
						t.Fatal(resp, err, "want", want)
					}
					assertNoContractCreate(t, dyn)
				} else if name == "bifrost-clone-frontend-smoke" {
					if err == nil || resp.OK || !strings.Contains(resp.Message, `workspace "source"`) {
						t.Fatal(resp, err)
					}
					assertNoContractCreate(t, dyn)
				} else {
					if err != nil || !resp.OK {
						t.Fatal(resp, err)
					}
					createdContractRun(t, dyn)
				}
			})
		}
	}
}

func sortedKeysStringMap(m map[string]map[string]string) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// fixtureClones are the repositories each Pipeline of the fixture clones at a
// run param, as infra's Pipelines of the same names declare them (the
// research pipelines' infra clone at main is left out: fixedRefClones); the
// fixture keeps only the clone tasks' names.
var fixtureClones = map[string][]string{
	"bifrost-deliver-stg":            {"bifrost-trade-api", "bifrost-trade-core", "bifrost-trade-frontend", "bifrost-trade-infra", "bifrost-trade-worker", "bifrost-ui"},
	"bifrost-deliver-prod":           {"bifrost-trade-api", "bifrost-trade-core", "bifrost-trade-frontend", "bifrost-trade-infra", "bifrost-trade-worker", "bifrost-ui"},
	"bifrost-deliver-research":       {"bifrost-research"},
	"bifrost-build-research-dagster": {"bifrost-research"},
	"bifrost-build-frontend-stg":     {"bifrost-trade-frontend", "bifrost-ui"},
	"bifrost-build-ib-gateway":       {"bifrost-platform-plugin"},
	"bifrost-build-market-data":      {"bifrost-platform-plugin-market-data"},
}

// withClones is pipe with one clone task per repository, each at the
// pipeline's revision, as infra's Pipelines declare a clone.
func withClones(pipe *unstructured.Unstructured, repos ...string) *unstructured.Unstructured {
	out := pipe.DeepCopy()
	spec, ok := out.Object["spec"].(map[string]any)
	if !ok {
		return out
	}
	tasks, _ := spec["tasks"].([]any)
	for _, repo := range repos {
		tasks = append(tasks, map[string]any{"name": "clone-" + repo, "params": []any{
			map[string]any{"name": "url", "value": "$(params.giteaBase)/" + repo + ".git"},
			map[string]any{"name": "revision", "value": "$(params.revision)"},
		}})
	}
	spec["tasks"] = tasks
	return out
}

// cloningPipelineIn gives the Pipeline name in dyn clone tasks for repos.
func cloningPipelineIn(t *testing.T, dyn *dynfake.FakeDynamicClient, name string, repos ...string) {
	t.Helper()
	if len(repos) == 0 {
		return
	}
	res := dyn.Resource(pipelineGVR).Namespace("cicd")
	pipe, err := res.Get(context.Background(), name, metav1.GetOptions{})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := res.Update(context.Background(), withClones(pipe, repos...), metav1.UpdateOptions{}); err != nil {
		t.Fatal(err)
	}
}

// Hardcode scan item 30: the research pipelines clone infra at main, so a
// research commit was looked for in infra too and every run refused; ref
// checks now skip a repository cloned only at a ref the Pipeline writes down.
func TestCloneReposSkipFixedRefClones(t *testing.T) {
	live := infraPipelines(t)
	for name, want := range map[string][]string{
		"bifrost-deliver-research":       {"bifrost-research"},
		"bifrost-build-research-dagster": {"bifrost-research"},
		"bifrost-deliver-stg":            {"bifrost-trade-api", "bifrost-trade-core", "bifrost-trade-frontend", "bifrost-trade-infra", "bifrost-trade-worker", "bifrost-ui"},
	} {
		if live[name] == nil {
			t.Fatal("infra Pipeline missing", name)
		}
		if got := cloneRepos(name, live[name]); !slices.Equal(got, want) {
			t.Fatalf("%s: %v, want %v", name, got, want)
		}
	}
}
