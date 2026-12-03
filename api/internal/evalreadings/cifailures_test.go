package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-11-20: the briefing read a fall in CI success (94.3% to 90.5%) as CI
// getting worse; the CI line traced 15 of 19 failed ci-* runs to guard tests
// stopping a commit (test-api, code-health) and 3 to ci-infra itself. The
// evidence ledger already names the failed tasks (statement.predicate.failed_tasks).
func TestCIFailuresByFailedTask(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 11, 21, 12, 0, 0, 0, time.UTC), 1)
	at := w.From.Add(time.Hour).Format(time.RFC3339)
	run := func(name, pipeline, result string) eventlog.Row {
		return eventlog.Row{Body: map[string]any{"kind": "ci", "run": name, "pipeline": pipeline, "result": result,
			"repo": "bifrost-platform", "revision": "c-" + name, "uid": "u-" + name, "started_at": at, "completed_at": at}}
	}
	rows := []eventlog.Row{
		run("ci-api-a", "ci-platform", "Failed"),
		run("ci-api-b", "ci-platform", "Failed"),
		run("ci-api-c", "ci-platform", "Succeeded"),
		run("land-x", "land", "Failed"),
	}
	// What the server's lookup returns per run (land runs write no evidence row).
	ledger := map[string][]string{
		"u-ci-api-a": {"test-api"},
		"u-ci-api-b": {"test-api", "code-health"},
	}
	look := func(repo, uid string) ([]string, error) { return ledger[uid], nil }
	got := map[string]float64{}
	for _, r := range ciFailureReadings(rows, look, w) {
		got[r.Labels["pipeline"]+"/"+r.Labels["failed_task"]] = *r.Value
	}
	want := map[string]float64{
		"ci-platform/test-api":    2,
		"ci-platform/code-health": 1,
		"land/unrecorded":         1, // land runs write no evidence row
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: got %v, want %v (all: %v)", k, got[k], v, got)
		}
	}
}

// Positive control for the case above: no failed run in the window is a
// measured zero, not unmeasured.
func TestCIFailuresNoneIsZero(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 11, 21, 12, 0, 0, 0, time.UTC), 1)
	rs := ciFailureReadings(nil, nil, w)
	if len(rs) != 1 || rs[0].Status != StatusOK || rs[0].Value == nil || *rs[0].Value != 0 {
		t.Fatalf("got %+v", rs)
	}
}

// 2026-12-03, verification line: wall_blocks and ci_failures read 3 ci_red
// unrecorded in 7 days; they were runs that timed out or were cancelled
// (ci-platform-h54pq, PipelineRunTimeout), which the evidence ledger writes no
// failed row for by design. A run with no failed task row is now labelled by
// its pipeline_seen reason; unrecorded is left for reason Failed with no row.
// A cancelled run is no wall block.
func TestFailedRunWithoutTasksLabelledByReason(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	at := w.From.Add(time.Hour).Format(time.RFC3339)
	run := func(name, reason string) eventlog.Row {
		b := map[string]any{"kind": "ci", "run": name, "pipeline": "ci-platform", "result": "Failed",
			"repo": "bifrost-platform", "revision": "c-" + name, "uid": "u-" + name, "started_at": at, "completed_at": at}
		if reason != "" {
			b["reason"] = reason
		}
		return eventlog.Row{Body: b}
	}
	rows := []eventlog.Row{run("a", "PipelineRunTimeout"), run("b", "Cancelled"), run("c", "Failed"), run("d", ""), run("e", "Failed")}
	look := func(repo, uid string) ([]string, error) {
		if uid == "u-e" {
			return []string{"test-api"}, nil
		}
		return nil, nil
	}
	got := map[string]float64{}
	for _, r := range ciFailureReadings(rows, look, w) {
		if r.Definition.Version != CIFailuresDefinitionVersion {
			t.Fatalf("version %q", r.Definition.Version)
		}
		got[r.Labels["failed_task"]] = *r.Value
	}
	want := map[string]float64{"reason:PipelineRunTimeout": 1, "reason:Cancelled": 1, "unrecorded": 2, "test-api": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: got %v, want %v (all: %v)", k, got[k], v, got)
		}
	}
	walls := map[string]int{}
	for _, b := range wallBlocks(rows, nil, look, w) {
		walls[b.wall]++
	}
	if walls["reason:Cancelled"] != 0 || walls["reason:PipelineRunTimeout"] != 1 || walls["unrecorded"] != 2 || walls["test-api"] != 1 || len(walls) != 3 {
		t.Fatalf("wall blocks: %v", walls)
	}
}

// 2026-12-03, verification line: two delivery walls (tekton.platform-prod.
// agentrt-schema, tekton.platform.verify-digests) stop a release by failing a
// task, and wall_blocks counted only kind=ci, so their blocks had no record.
// A failed delivery run is now deliver_failed, wall <pipeline>/<task>, the
// tasks from its own pipeline_seen failed_tasks (the evidence ledger keeps no
// delivery rows: one would turn the commit's CI red); cancelled runs are not
// counted, and the same task in another pipeline is another wall.
func TestDeliverFailedIsAWallBlock(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	at := w.From.Add(time.Hour).Format(time.RFC3339)
	run := func(name, pipeline, reason, tasks string) eventlog.Row {
		return eventlog.Row{Body: map[string]any{"kind": "delivery", "run": name, "pipeline": pipeline, "result": "Failed", "reason": reason,
			"repo": "bifrost-platform", "revision": "c1", "started_at": at, "completed_at": at, "failed_tasks": tasks}}
	}
	rows := []eventlog.Row{
		run("a", "bifrost-deliver-platform-prod", "Failed", "agentrt-schema"),
		run("b", "bifrost-deliver-platform-prod", "Failed", "agentrt-schema"), // rerun of the same commit: not added
		run("c", "bifrost-deliver-platform", "Failed", "rollout,smoke"),
		run("d", "bifrost-deliver-platform", "Cancelled", "rollout"),
		run("e", "bifrost-deliver-stg", "Failed", ""),
		run("f", "bifrost-deliver-stg", "PipelineRunTimeout", ""),
	}
	// The evidence lookup is not asked for delivery runs.
	look := func(repo, uid string) ([]string, error) { return []string{"from-evidence"}, nil }
	got := map[string]int{}
	for _, b := range wallBlocks(rows, nil, look, w) {
		if b.kind != "deliver_failed" {
			t.Fatalf("kind %q", b.kind)
		}
		got[b.wall]++
	}
	want := map[string]int{"bifrost-deliver-platform-prod/agentrt-schema": 1, "bifrost-deliver-platform/rollout": 1, "bifrost-deliver-platform/smoke": 1,
		"bifrost-deliver-stg/unrecorded": 1, "bifrost-deliver-stg/reason:PipelineRunTimeout": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: got %d, want %d (all %v)", k, got[k], v, got)
		}
	}
}

// 2026-12-03, verification line: 31 of 77 failed bifrost-ci-platform runs on
// 2026-12-02 read "unrecorded". They were bifrost-ui push gates, which run with
// revision "main"; the lookup asked the ledger by that revision and found no
// row, though each run had one. The lookup now names the run by its uid.
func TestFailedTasksLookedUpByRunUIDNotRevision(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	at := w.From.Add(time.Hour).Format(time.RFC3339)
	rows := []eventlog.Row{{Body: map[string]any{"kind": "ci", "run": "ci-platform-pk4hl", "uid": "u-pk4hl", "pipeline": "bifrost-ci-platform",
		"result": "Failed", "reason": "Failed", "repo": "bifrost-platform", "revision": "main", "started_at": at, "completed_at": at}}}
	ledger := map[string][]string{"u-pk4hl": {"test-console"}}
	look := func(repo, uid string) ([]string, error) { return ledger[uid], nil }
	rs := ciFailureReadings(rows, look, w)
	if len(rs) != 1 || rs[0].Labels["failed_task"] != "test-console" {
		t.Fatalf("got %+v", rs)
	}
}
