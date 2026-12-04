// Origin: 2026-12-04, api/internal/agentrt/landing had no tests (local 4090
// trial, 11-station/I43). The package holds no logic of its own: it re-exports
// mainhistory's answer and rules' repository registry, and carries the shapes
// and thresholds the landing reader and the delivery view publish. These tests
// keep those names the same things, not copies, and keep the published shapes
// what their readers see.
package landing

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/mainhistory"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/rules"
)

// TestEligibilityNamesAreMainhistorys checks the re-exports are mainhistory's
// own types and values, so a reader of either name holds one vocabulary.
func TestEligibilityNamesAreMainhistorys(t *testing.T) {
	// mainhistory's values are this package's constants, so each direction
	// assigns without a conversion.
	var fromLanding mainhistory.History = Effective
	var fromMain mainhistory.History = mainhistory.Effective
	if fromLanding != fromMain {
		t.Fatalf("landing.Effective %q != mainhistory.Effective %q", fromLanding, fromMain)
	}
	var mh mainhistory.MainHistory = MainHistory{State: Reverted, Commit: "a", RevertedBy: "b", Snapshot: "c"}
	var lm MainHistory = mainhistory.MainHistory{State: Effective, Commit: "d"}
	if mh.RevertedBy != "b" || lm.Commit != "d" {
		t.Fatalf("MainHistory alias lost a field: %+v %+v", mh, lm)
	}
}

// TestHistoryStatesAreTheClosedVocabulary checks the four answers, their wire
// strings, and that they are four different answers.
func TestHistoryStatesAreTheClosedVocabulary(t *testing.T) {
	for _, tt := range []struct {
		name string
		h    History
		want string
	}{
		{"Unknown", Unknown, "unknown"},
		{"Never", Never, "never"},
		{"Effective", Effective, "effective"},
		{"Reverted", Reverted, "reverted"},
	} {
		if string(tt.h) != tt.want {
			t.Errorf("%s is %q on the wire, want %q", tt.name, string(tt.h), tt.want)
		}
		if tt.h == "" {
			t.Errorf("%s is the empty History: an unset answer would read as a real one", tt.name)
		}
	}
	all := []History{Unknown, Never, Effective, Reverted}
	for i, a := range all {
		for j, b := range all {
			if i != j && a == b {
				t.Fatalf("states %d and %d are both %q", i, j, a)
			}
		}
	}
}

// TestLandingReposIsTheRulesRegistry checks LandingRepos is the same map rules
// parses its rules against, and LandingRepo the same struct, so a repository
// never exists under one name only.
func TestLandingReposIsTheRulesRegistry(t *testing.T) {
	if reflect.ValueOf(LandingRepos).Pointer() != reflect.ValueOf(rules.LandingRepositories).Pointer() {
		t.Fatal("LandingRepos is a copy of rules.LandingRepositories, not the same map")
	}
	var repo LandingRepo = rules.LandingRepository{Name: "x", Short: "x"}
	if repo.Name != "x" {
		t.Fatalf("LandingRepo alias lost a field: %+v", repo)
	}
	if len(LandingRepos) != len(rules.LandingRepositories) {
		t.Fatalf("%d repositories under landing, %d under rules", len(LandingRepos), len(rules.LandingRepositories))
	}
}

// TestLandingRepoRegistryTable checks what each closed registry entry says:
// its short name, remote, CI pipeline, the sibling checkouts it builds with,
// the results it pins from, and which grants it supports.
func TestLandingRepoRegistryTable(t *testing.T) {
	for _, tt := range []struct {
		repo              string
		short             string
		remote            string
		pipeline          string
		siblings          []string
		givesResults      map[string]string
		grant, floorGrant bool
	}{
		{
			repo: "bifrost-platform", short: "platform",
			remote:       "http://gitea.cicd.svc.cluster.local:3000/bifrost/bifrost-platform.git",
			pipeline:     "bifrost-ci-platform",
			siblings:     []string{"bifrost-ui"},
			givesResults: map[string]string{"revision": "platform-commit", "ui": "ui-commit", "infra": "infra-commit"},
			grant:        true, floorGrant: true,
		},
		{
			repo: "bifrost-trade-infra", short: "infra",
			remote:   "http://gitea.cicd.svc.cluster.local:3000/bifrost/bifrost-trade-infra.git",
			pipeline: "bifrost-ci-infra",
			siblings: []string{"bifrost-platform"},
			givesResults: map[string]string{"revision": "infra-commit", "base": "base-commit", "platform": "platform-commit",
				"tools": "tools-from", "policy": "doc-policy", "purpose": "purpose"},
			floorGrant: true,
		},
	} {
		got, ok := LandingRepos[tt.repo]
		if !ok {
			t.Fatalf("%s is not in the registry (keys: %v)", tt.repo, keys())
		}
		if got.Name != tt.repo {
			t.Errorf("%s: Name is %q, entries must name themselves", tt.repo, got.Name)
		}
		if got.Short != tt.short {
			t.Errorf("%s: Short is %q, want %q", tt.repo, got.Short, tt.short)
		}
		if got.Remote != tt.remote {
			t.Errorf("%s: Remote is %q, want %q", tt.repo, got.Remote, tt.remote)
		}
		if got.CIPipeline != tt.pipeline {
			t.Errorf("%s: CIPipeline is %q, want %q", tt.repo, got.CIPipeline, tt.pipeline)
		}
		if !reflect.DeepEqual(got.Siblings, tt.siblings) {
			t.Errorf("%s: Siblings is %v, want %v", tt.repo, got.Siblings, tt.siblings)
		}
		if !reflect.DeepEqual(got.CIResults, tt.givesResults) {
			t.Errorf("%s: CIResults is %v, want %v", tt.repo, got.CIResults, tt.givesResults)
		}
		if got.GrantSupported != tt.grant {
			t.Errorf("%s: GrantSupported is %v, want %v", tt.repo, got.GrantSupported, tt.grant)
		}
		if got.FloorGrantSupported != tt.floorGrant {
			t.Errorf("%s: FloorGrantSupported is %v, want %v", tt.repo, got.FloorGrantSupported, tt.floorGrant)
		}
	}
	if len(LandingRepos) != 2 {
		t.Fatalf("the registry holds %d repositories, not the closed two: %v", len(LandingRepos), keys())
	}
}

// keys lists the registry's repository names for a failure message.
func keys() []string {
	var out []string
	for name := range LandingRepos {
		out = append(out, name)
	}
	return out
}

// TestCINamePatternsAcceptOnlyLandingRuns checks each entry's run-name pattern:
// only that repository's landing CI runs, at any attempt, and nothing else.
func TestCINamePatternsAcceptOnlyLandingRuns(t *testing.T) {
	const hex24 = "0123456789abcdef01234567"
	for _, tt := range []struct {
		repo, run string
		want      bool
	}{
		{"bifrost-platform", "landing-ci-" + hex24 + "-1", true},
		{"bifrost-platform", "landing-ci-" + hex24 + "-2", true},
		{"bifrost-platform", "landing-ci-" + hex24 + "-3", false},
		{"bifrost-platform", "landing-ci-infra-" + hex24 + "-1", false},
		{"bifrost-platform", "landing-ci-" + hex24[:23] + "-1", false},
		{"bifrost-platform", "landing-ci-0123456789ABCDEF01234567-1", false},
		{"bifrost-platform", "build-" + hex24 + "-1", false},
		{"bifrost-trade-infra", "landing-ci-infra-" + hex24 + "-1", true},
		{"bifrost-trade-infra", "landing-ci-infra-" + hex24 + "-12", true},
		{"bifrost-trade-infra", "landing-ci-infra-" + hex24 + "-01", false},
		{"bifrost-trade-infra", "landing-ci-infra-" + hex24 + "-0", false},
		{"bifrost-trade-infra", "landing-ci-" + hex24 + "-1", false},
		{"bifrost-trade-infra", "landing-ci-infra-" + hex24 + "-1x", false},
	} {
		repo, ok := LandingRepos[tt.repo]
		if !ok {
			t.Fatalf("%s is not in the registry", tt.repo)
		}
		if got := repo.CINamePattern.MatchString(tt.run); got != tt.want {
			t.Errorf("%s pattern on %q: got %v, want %v", tt.repo, tt.run, got, tt.want)
		}
	}
}

// TestCIFailureJSONShape checks the JSON a red landing CI is told in: the
// required keys always appear, the optional ones only when filled, and a nil
// TaskRuns list stays null so a reader can tell "nothing read" from "nothing
// failed".
func TestCIFailureJSONShape(t *testing.T) {
	for _, tt := range []struct {
		name string
		in   CIFailure
		want string
	}{
		{"empty", CIFailure{}, `{"pipeline":"","run":"","task_runs":null}`},
		{"unread task runs", CIFailure{Pipeline: "bifrost-ci-platform", Run: "land-1", ReadError: "taskruns: forbidden"},
			`{"pipeline":"bifrost-ci-platform","run":"land-1","task_runs":null,"read_error":"taskruns: forbidden"}`},
		{"one named failure", CIFailure{Pipeline: "p", Run: "r", TaskRuns: []CIFailedTask{{Name: "unit-test"}}},
			`{"pipeline":"p","run":"r","task_runs":[{"name":"unit-test"}]}`},
		{"one full failure", CIFailure{Pipeline: "p", Run: "r", ReadError: "second reader failed",
			TaskRuns: []CIFailedTask{{Name: "tr-1", PipelineTask: "unit-test", Step: "go-test", Message: "exit 1", LogTail: "--- FAIL"}}},
			`{"pipeline":"p","run":"r","task_runs":[{"name":"tr-1","pipeline_task":"unit-test","step":"go-test","message":"exit 1","log_tail":"--- FAIL"}],"read_error":"second reader failed"}`},
		{"empty slice is an array", CIFailure{Pipeline: "p", Run: "r", TaskRuns: []CIFailedTask{}},
			`{"pipeline":"p","run":"r","task_runs":[]}`},
	} {
		raw, err := json.Marshal(tt.in)
		if err != nil {
			t.Fatalf("%s: %v", tt.name, err)
		}
		if string(raw) != tt.want {
			t.Errorf("%s: JSON is\n  %s\nwant\n  %s", tt.name, raw, tt.want)
		}
		var back CIFailure
		if err = json.Unmarshal(raw, &back); err != nil {
			t.Fatalf("%s: back: %v", tt.name, err)
		}
		if back.Pipeline != tt.in.Pipeline || back.Run != tt.in.Run || back.ReadError != tt.in.ReadError {
			t.Errorf("%s: pipeline/run/read_error lost: %+v", tt.name, back)
		}
		if len(back.TaskRuns) != len(tt.in.TaskRuns) {
			t.Errorf("%s: %d task runs back, %d in", tt.name, len(back.TaskRuns), len(tt.in.TaskRuns))
			continue
		}
		for i, want := range tt.in.TaskRuns {
			if back.TaskRuns[i] != want {
				t.Errorf("%s: task run %d is %+v, want %+v", tt.name, i, back.TaskRuns[i], want)
			}
		}
	}
}

// TestCIFailureBounds checks the bounds the CI reader cuts to: how many failed
// TaskRuns are kept, and how long each message and log tail may be.
func TestCIFailureBounds(t *testing.T) {
	for _, tt := range []struct {
		name string
		got  int
		want int
	}{
		{"CIFailedTasksMax", CIFailedTasksMax, 8},
		{"CIFailureMessageBytes", CIFailureMessageBytes, 2048},
		{"CIFailureLogBytes", CIFailureLogBytes, 4096},
	} {
		if tt.got != tt.want {
			t.Errorf("%s is %d, want %d", tt.name, tt.got, tt.want)
		}
		if tt.got <= 0 {
			t.Errorf("%s is %d: a non-positive bound cuts everything away", tt.name, tt.got)
		}
	}
	if CIFailureLogBytes < CIFailureMessageBytes {
		t.Fatalf("a log tail (%d bytes) may not be shorter than a message (%d bytes)", CIFailureLogBytes, CIFailureMessageBytes)
	}
}

// TestWaitBoundariesPublishesTheHistoricalThresholds checks the delivery view's
// five named waits and nothing else, each at the compiled value.
func TestWaitBoundariesPublishesTheHistoricalThresholds(t *testing.T) {
	got := WaitBoundaries()
	for _, tt := range []struct {
		key  string
		want time.Duration
	}{
		{"infra_missing_ci", 10 * time.Minute},
		{"platform_missing_ci", 30 * time.Second},
		{"ci_running_park", 30 * time.Minute},
		{"root_execution", ClaimWindow},
		{"approval_wait", WaitWindow},
	} {
		have, ok := got[tt.key]
		if !ok {
			t.Errorf("%s is not in WaitBoundaries: %v", tt.key, got)
			continue
		}
		if have != tt.want {
			t.Errorf("%s is %v, want %v", tt.key, have, tt.want)
		}
	}
	if len(got) != 5 {
		t.Fatalf("WaitBoundaries has %d entries, want 5: %v", len(got), got)
	}
	if ClaimWindow != 6*time.Hour || WaitWindow != 72*time.Hour {
		t.Fatalf("historical windows are ClaimWindow %v and WaitWindow %v", ClaimWindow, WaitWindow)
	}
}

// TestWaitBoundariesIsFreshEachCall checks a caller cannot change the compiled
// thresholds by writing in the map it was handed.
func TestWaitBoundariesIsFreshEachCall(t *testing.T) {
	first := WaitBoundaries()
	first["ci_running_park"] = time.Nanosecond
	delete(first, "approval_wait")
	second := WaitBoundaries()
	if second["ci_running_park"] != ciRunningParkAfter {
		t.Errorf("ci_running_park became %v after another caller wrote it", second["ci_running_park"])
	}
	if _, ok := second["approval_wait"]; !ok {
		t.Errorf("approval_wait disappeared after another caller deleted it: %v", second)
	}
	if reflect.DeepEqual(first, second) {
		t.Error("the two calls handed back the same map")
	}
}

// TestCIRunCarriesOneRunEvidence checks one CIRun holds what the same run
// wrote: its revision, the P and U a STG snapshot pins, the results of an
// infra repository-aware run, and reuse provenance only when a run is reused.
func TestCIRunCarriesOneRunEvidence(t *testing.T) {
	created := time.Date(2026, 12, 4, 9, 30, 0, 0, time.UTC)
	for _, tt := range []struct {
		name        string
		in          CIRun
		wantResults map[string]string
		wantScope   CIScope
	}{
		{"no run yet", CIRun{}, nil, CIScope{}},
		{"a running run has pinned nothing", CIRun{Run: "land-7", R: "abc", Status: "Running", CreatedAt: created}, nil, CIScope{}},
		{"platform run pins P and U and its api scope",
			CIRun{Run: "land-7", R: "abc", Status: "Succeeded", CreatedAt: created,
				UID: "u-1", PlatformCommit: "abc", UICommit: "ui-9", InfraCommit: "in-3",
				Scope: CIScope{Scope: "api", Packages: "internal/agentrt/landing", StoreRun: "yes", Why: "changed api"}},
			nil,
			CIScope{Scope: "api", Packages: "internal/agentrt/landing", StoreRun: "yes", Why: "changed api"}},
		{"infra run answers per repository",
			CIRun{Run: "land-infra-2", R: "def", Status: "Succeeded", CreatedAt: created, InfraCommit: "def",
				Results: map[string]string{"bifrost-platform": "abc", "bifrost-trade-infra": "def"}},
			map[string]string{"bifrost-platform": "abc", "bifrost-trade-infra": "def"}, CIScope{}},
		{"same-tree reuse names who tested the tree",
			CIRun{Run: "land-3", R: "abc", Status: "Succeeded", CreatedAt: created,
				Tree: "tree-1", TestedBy: "land-1", TestedUID: "u-0"}, nil, CIScope{}},
	} {
		if tt.in.Status == "" && tt.in.UID != "" {
			t.Fatalf("%s: a run with no status pinned a UID", tt.name)
		}
		if !reflect.DeepEqual(tt.in.Results, tt.wantResults) {
			t.Errorf("%s: Results is %v, want %v", tt.name, tt.in.Results, tt.wantResults)
		}
		if tt.in.Scope != tt.wantScope {
			t.Errorf("%s: Scope is %+v, want %+v", tt.name, tt.in.Scope, tt.wantScope)
		}
		if !tt.in.CreatedAt.IsZero() && tt.in.CreatedAt != created {
			t.Errorf("%s: CreatedAt is %v, want %v", tt.name, tt.in.CreatedAt, created)
		}
		if tt.name == "no run yet" {
			for _, s := range []string{tt.in.Run, tt.in.R, tt.in.Status, tt.in.UID, tt.in.PlatformCommit, tt.in.UICommit, tt.in.InfraCommit, tt.in.Tree, tt.in.TestedBy, tt.in.TestedUID} {
				if s != "" {
					t.Errorf("%s: the zero CIRun holds %q", tt.name, s)
				}
			}
			if !tt.in.CreatedAt.IsZero() || tt.in.Results != nil {
				t.Errorf("%s: the zero CIRun is not empty: %+v", tt.name, tt.in)
			}
		}
	}
}
