package delivery

import (
	"context"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The repositories infra's python-ci trigger runs bifrost-ci-python for (trigger-trade-ci.yaml);
// TestPythonCIRepoFilterEquivalence keeps the two lists equal. The plugins joined 2026-12-06 so a
// plugin commit has the ci run a PROD apply asks for (I37).
var pythonCIRepos = []string{"bifrost-trade-core", "bifrost-trade-api", "bifrost-trade-worker", "bifrost-research",
	"bifrost-platform-plugin", "bifrost-platform-plugin-market-data", "bifrost-platform-plugin-flex-query"}

// isCIPipeline names the four CI pipelines whose inputs are their own (a
// repo param, a repo-url, the infra check's refs). A repository's CI
// rendered from infra's template is recognised by declaredCIRepo instead.
func isCIPipeline(name string) bool {
	switch name {
	case "bifrost-ci-platform", "bifrost-ci-frontend", "bifrost-ci-python", "bifrost-ci-infra":
		return true
	}
	return false
}

// A repository's CI rendered from infra's template (scripts/cicd/new_repo_ci.py,
// R0C) is a Pipeline named bifrost-ci-<short> that says in its own labels
// which repository it tests. The Pipeline is the declaration: the platform
// keeps no list of these repositories.
const (
	ciPipelinePrefix   = "bifrost-ci-"
	ciPurposeLabel     = "bifrost.io/purpose"
	ciPurposeTemplated = "ci"
	ciRepoLabel        = "bifrost.io/repo"
)

var ciRepoName = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,98}[a-z0-9])?$`)

// declaredCIRepo is the repository pipe tests when it is a templated CI
// Pipeline: named bifrost-ci-<short>, labelled bifrost.io/purpose=ci and
// bifrost.io/repo=<repository>. "" for every other Pipeline: the four of
// isCIPipeline, bifrost-ci-cache-trim (purpose ci-cache), and any name or
// label that does not fit.
func declaredCIRepo(name string, pipe *unstructured.Unstructured) string {
	if pipe == nil || isCIPipeline(name) || !strings.HasPrefix(name, ciPipelinePrefix) || pipe.GetName() != name {
		return ""
	}
	labels := pipe.GetLabels()
	if labels[ciPurposeLabel] != ciPurposeTemplated || !ciRepoName.MatchString(labels[ciRepoLabel]) {
		return ""
	}
	return labels[ciRepoLabel]
}

// declaredCIRepoOf reads the Pipeline name when it may be a templated CI and
// returns the repository it declares. A Pipeline that cannot be read is not
// one: the run then takes the general path, whose ref check refuses a commit
// missing from the repositories the Pipeline clones.
func (s *Service) declaredCIRepoOf(ctx context.Context, name string) string {
	if isCIPipeline(name) || !strings.HasPrefix(name, ciPipelinePrefix) {
		return ""
	}
	dyn, err := s.buildDynamicClient()
	if err != nil {
		return ""
	}
	pipe, err := dyn.Resource(pipelineGVR).Namespace(s.PipelinesNamespace()).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		return ""
	}
	return declaredCIRepo(name, pipe)
}

// Resolve the effective commit before probing its repository. CI callers cannot
// override the trigger's other refs or source settings.
func ciRunInputs(name, revision string, extra map[string]string) (string, string, error) {
	return ciRunInputsOf(name, "", revision, extra)
}

// ciRunInputsOf is ciRunInputs with declared, the repository a templated CI
// declares ("" for the four of isCIPipeline). A templated CI takes the
// revision only: its ref stays the pipeline's default, so a run started here
// never builds the image a push to main builds.
func ciRunInputsOf(name, declared, revision string, extra map[string]string) (string, string, error) {
	if name == "bifrost-ci-infra" {
		params, err := infraPipelineInputs(name, revision, extra)
		return params["revision"], "bifrost-trade-infra", err
	}
	keys := make([]string, 0, len(extra))
	for key := range extra {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	for _, key := range keys {
		if key != "revision" && !(name == "bifrost-ci-python" && key == "repo") {
			return "", "", fmt.Errorf("param %q cannot be set by the caller for CI", key)
		}
	}
	if value, ok := extra["revision"]; ok {
		if revision != "" && revision != value {
			return "", "", fmt.Errorf("revision %q and params.revision %q must match", revision, value)
		}
		revision = value
	}
	if !callerParamSHA.MatchString(revision) {
		return "", "", fmt.Errorf("revision %q must be a 40-character lowercase git SHA", revision)
	}
	repo := ""
	switch name {
	case "bifrost-ci-platform":
		repo = "bifrost-platform"
	case "bifrost-ci-frontend":
		repo = "bifrost-trade-frontend"
	case "bifrost-ci-python":
		repo = extra["repo"]
		if !slices.Contains(pythonCIRepos, repo) {
			return "", "", fmt.Errorf("param repo %q is not an accepted python-ci repository", repo)
		}
	default:
		if declared == "" {
			return "", "", fmt.Errorf("pipeline %q is not a CI pipeline", name)
		}
		repo = declared
	}
	return revision, repo, nil
}

// platformCIRepoURL is the repository bifrost-ci-platform clones P from. W-31
// B5's release reader accepts a platform CI run only when its spec.params name
// exactly this repo-url; it never infers it from the Pipeline default.
const platformCIRepoURL = giteaInClusterBase + "/" + giteaOrg + "/bifrost-platform.git"

func ciRunSpec(name, revision, repo string) map[string]any {
	params := []map[string]any{{"name": "revision", "value": revision}}
	switch {
	case name == "bifrost-ci-python":
		params = append(params, map[string]any{"name": "repo", "value": repo})
	case isCIPipeline(name):
		params = append(params, map[string]any{"name": "uiRevision", "value": "stable"})
	}
	if name == "bifrost-ci-platform" {
		params = append(params, map[string]any{"name": "repo-url", "value": platformCIRepoURL})
		// The webhook trigger passes the commit a push moved from (infra
		// trigger-trade-ci.yaml, R5:5.7 CI time); a run started here names
		// none, so it tests the whole suite.
		params = append(params, map[string]any{"name": "base", "value": ""})
	}
	size := "2Gi"
	if name == "bifrost-ci-frontend" {
		size = "3Gi"
	}
	template := amd64CITaskRunTemplate()
	if name == "bifrost-ci-platform" {
		template = ciRunTaskRunTemplate()
	}
	return map[string]any{
		"pipelineRef":     map[string]any{"name": name},
		"params":          params,
		"taskRunTemplate": template,
		"workspaces": []map[string]any{{"name": "source", "volumeClaimTemplate": map[string]any{"spec": map[string]any{
			"accessModes": []any{"ReadWriteOnce"}, "storageClassName": "local-path", "resources": map[string]any{"requests": map[string]any{"storage": size}},
		}}}},
	}
}
