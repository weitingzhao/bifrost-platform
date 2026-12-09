package runfacts

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/types"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
)

func headRun(name, pipeline string, created time.Time, condition string, params map[string]string) unstructured.Unstructured {
	var ps []any
	for k, v := range params {
		ps = append(ps, map[string]any{"name": k, "value": v})
	}
	u := unstructured.Unstructured{Object: map[string]any{
		"metadata": map[string]any{"name": name},
		"spec":     map[string]any{"pipelineRef": map[string]any{"name": pipeline}, "params": ps},
	}}
	u.SetCreationTimestamp(metav1.NewTime(created))
	if condition != "" {
		u.Object["status"] = map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": condition}}}
	}
	return u
}

func TestPipelineRunFact(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	for _, tc := range []struct {
		name, pipeline, status, repo, url, wantRepo, kind string
		start                                             bool
	}{
		{"landing-ci-1", "bifrost-ci-platform", "True", "platform", "https://example/ignored.git", "platform", "ci", true},
		{"delivery-1", "bifrost-deliver-platform", "False", "", "https://example/platform.git", "bifrost-platform", "delivery", false},
		{"delivery-prod", "bifrost-deliver-platform-prod", "True", "", "", "bifrost-platform", "delivery", true},
		{"delivery-labelled", "bifrost-deliver-platform-prod", "True", "custom", "", "custom", "delivery", true},
		{"delivery-other", "bifrost-deliver-other", "True", "", "https://example/platform.git", "", "delivery", true},
		{"other-1", "other", "True", "", "", "", "other", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			run := unstructured.Unstructured{Object: map[string]any{
				"spec": map[string]any{"pipelineRef": map[string]any{"name": tc.pipeline}, "params": []any{
					map[string]any{"name": "repo-url", "value": tc.url},
					map[string]any{"name": "revision", "value": commitForExternalRecord},
					map[string]any{"name": "secret", "value": "private"},
				}},
				"status": map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": tc.status, "reason": "two words", "message": "private"}}, "completionTime": at.Add(time.Minute).Format(time.RFC3339)},
			}}
			run.SetName(tc.name)
			run.SetUID(types.UID("uid"))
			run.SetCreationTimestamp(metav1.NewTime(at))
			run.SetLabels(map[string]string{"bifrost.io/repo": tc.repo})
			if tc.start {
				_ = unstructured.SetNestedField(run.Object, at.Format(time.RFC3339), "status", "startTime")
			}
			f, ok := PipelineRun(run)
			result := "Succeeded"
			if tc.status == "False" {
				result = "Failed"
			}
			if !ok || f.Result != result || f.Kind != tc.kind || f.Repo != tc.wantRepo || f.Revision != commitForExternalRecord || !f.StartedAt.Equal(at) || f.Reason != "" {
				t.Fatalf("fact: %+v %v", f, ok)
			}
			if _, exists := f.Body()["tree"]; exists {
				t.Fatal("legacy tree present")
			}
			if _, exists := f.Body()["tested_by"]; exists {
				t.Fatal("legacy tested_by present")
			}
			_ = unstructured.SetNestedSlice(run.Object, []any{map[string]any{"name": "platform-tree", "value": commitForExternalRecord}, map[string]any{"name": "tested-by", "value": "ci-original"}}, "status", "results")
			withResults, yes := PipelineRun(run)
			if !yes || withResults.Body()["tree"] != commitForExternalRecord || withResults.Body()["tested_by"] != "ci-original" {
				t.Fatalf("results: %+v", withResults)
			}
			raw, _ := json.Marshal(f.Body())
			if strings.Contains(string(raw), "private") {
				t.Fatal("private payload retained")
			}
			for _, reason := range []string{"Completed", strings.Repeat("A", 65)} {
				_ = unstructured.SetNestedField(run.Object, []any{map[string]any{"type": "Succeeded", "status": tc.status, "reason": reason}}, "status", "conditions")
				got, ok := PipelineRun(run)
				want := reason
				if len(reason) > 64 {
					want = ""
				}
				if !ok || got.Reason != want {
					t.Fatalf("reason: %+v %v", got, ok)
				}
			}
			_ = unstructured.SetNestedField(run.Object, []any{map[string]any{"type": "Succeeded", "status": "Unknown"}}, "status", "conditions")
			if _, ok := PipelineRun(run); ok {
				t.Fatal("unfinished run recorded")
			}
		})
	}
}

func TestLandResultsOptionalAndScoped(t *testing.T) {
	for _, pipeline := range []string{"bifrost-land", "bifrost-ci-platform"} {
		run := headRun("land-one", pipeline, time.Now().UTC(), "True", map[string]string{"revision": commitForExternalRecord})
		run.SetUID("uid-one")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "startTime")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "completionTime")
		old, ok := PipelineRun(run)
		if !ok || old.LandedCommit != "" || seenfacts.CheckExternal("pipeline_seen", old.Body()) != nil {
			t.Fatalf("legacy: %+v", old)
		}
		_ = unstructured.SetNestedSlice(run.Object, []any{map[string]any{"name": "commit", "value": commitForExternalRecord}, map[string]any{"name": "change-ids", "value": "Ione Itwo"}, map[string]any{"name": "outcome", "value": "landed"}}, "status", "results")
		got, ok := PipelineRun(run)
		if !ok || seenfacts.CheckExternal("pipeline_seen", got.Body()) != nil {
			t.Fatalf("new: %+v", got)
		}
		if pipeline == "bifrost-land" {
			if got.LandedCommit != commitForExternalRecord || got.ChangeIDs != "Ione Itwo" || got.Outcome != "landed" {
				t.Fatal(got)
			}
		} else if got.LandedCommit != "" || got.ChangeIDs != "" || got.Outcome != "" {
			t.Fatal(got)
		}
	}
}

// Origin: 2026-11-21. Land refusals lived only in the land TaskRun, kept one
// day (7 days: 107 refused, 61 of them with a green CI), so nobody could count
// why. A refused bifrost-land run now carries its refusal as a run result
// (infra pipeline-land.yaml's finally task) and pipeline_seen records it.
func TestARefusedLandRecordsItsRefusal(t *testing.T) {
	const why = "refused: the branch is behind main and Gitea could not rebase it (409 rebase failed because of conflict). Rebase it onto main and push it to a ready/ branch again"
	for _, pipeline := range []string{"bifrost-land", "bifrost-ci-platform"} {
		run := headRun("land-two", pipeline, time.Now().UTC(), "False", map[string]string{"revision": commitForExternalRecord})
		run.SetUID("uid-two")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "startTime")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "completionTime")
		_ = unstructured.SetNestedSlice(run.Object, []any{map[string]any{"name": "refusal", "value": why}}, "status", "results")
		got, ok := PipelineRun(run)
		if !ok || got.Result != "Failed" {
			t.Fatalf("%s: %+v", pipeline, got)
		}
		b := got.Body()
		if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
			t.Fatalf("%s: %v", pipeline, err)
		}
		if want := map[bool]string{true: why}[pipeline == "bifrost-land"]; got.Refusal != want || (want == "") != (b["refusal"] == nil) {
			t.Fatalf("%s: refusal %q, body %v", pipeline, got.Refusal, b["refusal"])
		}
	}
}

// Origin: 2026-11-30, metrics line: the evidence ledger kept a landing's outcome
// and refusal but not its rerun and trailers results, so the readings of
// landings had nothing to count. A landed run records both; another
// pipeline's results of the same names are not landing facts (control).
func TestALandedRunRecordsItsRerunAndTrailers(t *testing.T) {
	for _, pipeline := range []string{"bifrost-land", "bifrost-ci-platform"} {
		run := headRun("land-three", pipeline, time.Now().UTC(), "True", map[string]string{"revision": commitForExternalRecord})
		run.SetUID("uid-three")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "startTime")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "completionTime")
		_ = unstructured.SetNestedSlice(run.Object, []any{map[string]any{"name": "rerun", "value": "skipped"},
			map[string]any{"name": "trailers", "value": "Change-Id added to 0123456789ab"}}, "status", "results")
		got, ok := PipelineRun(run)
		if !ok {
			t.Fatal(pipeline)
		}
		b := got.Body()
		if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
			t.Fatalf("%s: %v", pipeline, err)
		}
		land := pipeline == "bifrost-land"
		if (b["rerun"] == "skipped") != land || (b["trailers"] == "Change-Id added to 0123456789ab") != land {
			t.Fatalf("%s: %v", pipeline, b)
		}
	}
}

// Origin: 2026-12-01, metrics line (wall_blocks): a refusal was kept only as
// its sentence, so counting refusals by kind needed a second copy of the
// admission.yaml prefixes. A refused landing records the id of the refusal it
// matched; another pipeline's result of that name is not a landing fact
// (control).
func TestARefusedLandRecordsItsRefusalID(t *testing.T) {
	for _, pipeline := range []string{"bifrost-land", "bifrost-ci-platform"} {
		run := headRun("land-four", pipeline, time.Now().UTC(), "False", map[string]string{"revision": commitForExternalRecord})
		run.SetUID("uid-four")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "startTime")
		_ = unstructured.SetNestedField(run.Object, time.Now().UTC().Format(time.RFC3339), "status", "completionTime")
		_ = unstructured.SetNestedSlice(run.Object, []any{map[string]any{"name": "refusal", "value": "refused: no CI run of x that counts succeeded"},
			map[string]any{"name": "refusal-id", "value": "ci-not-green"}}, "status", "results")
		got, ok := PipelineRun(run)
		if !ok {
			t.Fatal(pipeline)
		}
		b := got.Body()
		if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
			t.Fatalf("%s: %v", pipeline, err)
		}
		land := pipeline == "bifrost-land"
		if (got.RefusalID == "ci-not-green") != land || (b["refusal_id"] == "ci-not-green") != land || (!land && b["refusal_id"] != nil) {
			t.Fatalf("%s: refusal_id %q, body %v", pipeline, got.RefusalID, b)
		}
	}
}

const commitForExternalRecord = "2333e00753f91c74c8b2f4d693a803f8e89e7892"

func TestPipelineRunFactReadsWhatACIRunTested(t *testing.T) {
	t.Parallel()
	a, b, c, d := strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40), strings.Repeat("d", 40)
	run := func(pipeline, repo string, results map[string]string) seenfacts.PipelineRun {
		var list []any
		for k, v := range results {
			list = append(list, map[string]any{"name": k, "value": v})
		}
		u := unstructured.Unstructured{Object: map[string]any{
			"spec":   map[string]any{"pipelineRef": map[string]any{"name": pipeline}},
			"status": map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": "True", "reason": "Succeeded"}}, "results": list},
		}}
		u.SetName("r")
		u.SetLabels(map[string]string{"bifrost.io/repo": repo})
		f, ok := PipelineRun(u)
		if !ok {
			t.Fatal("not a fact")
		}
		return f
	}
	f := run("bifrost-ci-platform", "bifrost-platform", map[string]string{"platform-commit": a, "platform-tree": b, "ui-commit": c, "infra-commit": d,
		"api-scope": "incremental", "base-commit": a, "tested-by": "r", "failed-tests": ""})
	want := []seenfacts.RepoAt{{Repo: "bifrost-platform", Commit: a, Tree: b}, {Repo: "bifrost-trade-infra", Commit: d}, {Repo: "bifrost-ui", Commit: c}}
	if !reflect.DeepEqual(f.Inputs, want) || f.Scope != "incremental" || f.Tree != b {
		t.Fatalf("platform run: %+v scope %q", f.Inputs, f.Scope)
	}
	// A core run of the Python pipeline names core twice: the run's own wins.
	f = run("bifrost-ci-python", "bifrost-trade-core", map[string]string{"repo-commit": a, "repo-tree": b, "core-commit": c, "core-tree": d,
		"infra-commit": c, "infra-tree": d, "ui-commit": "main"})
	want = []seenfacts.RepoAt{{Repo: "bifrost-trade-core", Commit: a, Tree: b}, {Repo: "bifrost-trade-infra", Commit: c, Tree: d}}
	if !reflect.DeepEqual(f.Inputs, want) || f.Scope != "" {
		t.Fatalf("python run: %+v scope %q", f.Inputs, f.Scope)
	}
	f = run("bifrost-ci-python", "bifrost-research", map[string]string{"source-commit": a, "source-tree": b, "infra-commit": c, "infra-tree": d})
	want = []seenfacts.RepoAt{{Repo: "bifrost-research", Commit: a, Tree: b}, {Repo: "bifrost-trade-infra", Commit: c, Tree: d}}
	if !reflect.DeepEqual(f.Inputs, want) {
		t.Fatalf("research run: %+v", f.Inputs)
	}
	// An infra run reports the platform checkout it used as platform-tree:
	// an input, and not the tree of the run's repository.
	f = run("bifrost-ci-infra", "bifrost-trade-infra", map[string]string{"infra-commit": a, "infra-tree": b, "platform-commit": c, "platform-tree": d})
	want = []seenfacts.RepoAt{{Repo: "bifrost-platform", Commit: c, Tree: d}, {Repo: "bifrost-trade-infra", Commit: a, Tree: b}}
	if !reflect.DeepEqual(f.Inputs, want) || f.Tree != "" {
		t.Fatalf("infra run: %+v tree %q", f.Inputs, f.Tree)
	}
	if f = run("bifrost-deliver-platform", "", map[string]string{"agentd-commit": a, "platform-commit": a}); len(f.Inputs) != 0 {
		t.Fatalf("delivery run has inputs: %+v", f.Inputs)
	}
	// Record-only checks (12-08, sdk-map-ui: the ui-blocks probe tests): each
	// check-<name> result of a CI run is kept as name and outcome; a value
	// that is not one word, or a name that is not a task name, is not.
	f = run("bifrost-ci-platform", "bifrost-platform", map[string]string{"platform-commit": a, "platform-tree": b,
		"check-ui-blocks-tests": "failed", "check-mcp-tests": "passed", "check-Bad": "passed", "check-odd": "two words"})
	if !reflect.DeepEqual(f.Checks, map[string]string{"ui-blocks-tests": "failed", "mcp-tests": "passed"}) {
		t.Fatalf("checks: %v", f.Checks)
	}
	if f = run("bifrost-deliver-platform", "", map[string]string{"check-ui-blocks-tests": "passed"}); f.Checks != nil {
		t.Fatalf("a delivery run's checks: %v", f.Checks)
	}
}

// Origin: 2026-12-01, ev-243969 (TD-598): ci-platform-nlqxx, started by a
// bifrost-ui push (trigger platform-ci-ui), failed on platform's main with
// that ui commit, and its red woke the author of platform's main. Runs that
// check a ui commit are probes: the two push triggers and the agent's ui
// check. A run of platform's own push is not one (control).
func TestAUIProbeRunIsMarked(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		labels map[string]string
		want   bool
	}{
		{map[string]string{"triggers.tekton.dev/trigger": "platform-ci-ui"}, true},
		{map[string]string{"triggers.tekton.dev/trigger": "frontend-ci-ui"}, true},
		{map[string]string{"bifrost.io/trigger": "agentrt-ui-check"}, true},
		{map[string]string{"triggers.tekton.dev/trigger": "platform-ci"}, false},
		{map[string]string{"bifrost.io/trigger": "agentrt-full-ci"}, false},
	} {
		run := headRun("ci-probe", "bifrost-ci-platform", time.Now().UTC(), "False", map[string]string{"revision": commitForExternalRecord})
		run.SetLabels(tc.labels)
		got, ok := PipelineRun(run)
		if !ok || got.Probe != tc.want {
			t.Errorf("labels %v: probe %v, want %v", tc.labels, got.Probe, tc.want)
		}
	}
}

// 2026-12-05: metrics line asked to tell batch-candidate CI reds from a seat's own (ci_failures/wall_blocks double counts)
// A CI run of refs/heads/ready/train/<land run> judged a landing batch; any
// other ref, an empty one, or no annotation (control) is not one, and only a
// run with the annotation says so.
func TestACIRunOfATrainRefIsABatch(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		pipeline, branch  string
		annotated         bool
		branched, batched bool
	}{
		{"bifrost-ci-platform", "refs/heads/ready/train/land-abcde", true, true, true},
		{"bifrost-ci-platform", "refs/heads/ready/ci-batch-flag", true, true, false},
		{"bifrost-ci-infra", "refs/heads/main", true, true, false},
		{"bifrost-ci-platform", "", true, true, false},
		{"bifrost-ci-platform", "", false, false, false},
		{"bifrost-land", "refs/heads/ready/train/land-abcde", true, false, false},
	} {
		run := headRun("ci-x", tc.pipeline, time.Now().UTC(), "False", map[string]string{"revision": commitForExternalRecord})
		if tc.annotated {
			run.SetAnnotations(map[string]string{BranchAnnotation: tc.branch})
		}
		got, ok := PipelineRun(run)
		if !ok || got.Branched != tc.branched || got.Batch != tc.batched {
			t.Errorf("%s %q (annotated %v): branched %v batch %v, want %v %v", tc.pipeline, tc.branch, tc.annotated, got.Branched, got.Batch, tc.branched, tc.batched)
		}
	}
}
