package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-12-11, SDK audit m_01M9M6CR5E3MRY6K0QN295F3NB: asked which pipeline
// failed most in 7 days, three agents read ci_failures and answered platform
// ~175 where Prometheus said bifrost-land 236 and ci-platform 154: ci_failures
// counts a run once per failed task and leaves the landing pipeline out.
func TestCIFailedRunReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(time.Hour)
	run := func(uid, kind, pipeline, result string, extra map[string]any) eventlog.Row {
		b := map[string]any{"uid": uid, "kind": kind, "pipeline": pipeline, "result": result,
			"started_at": ts(at), "completed_at": ts(at.Add(time.Minute))}
		for k, v := range extra {
			b[k] = v
		}
		return row("pipeline_seen", at, b)
	}
	rows := []eventlog.Row{
		// One run failed on two tasks: one failed run.
		run("a", "ci", "bifrost-ci-platform", "Failed", map[string]any{"reason": "Failed", "failed_tasks": "test-api,code-health"}),
		run("b", "ci", "bifrost-ci-platform", "Succeeded", nil),
		// A cancelled run is not a failure.
		run("c", "ci", "bifrost-ci-platform", "Failed", map[string]any{"reason": "Cancelled"}),
		run("d", "ci", "bifrost-ci-infra", "Succeeded", nil),
		// Landing: a refusal (no outcome; the pipeline writes outcome only when it landed), a plain failure, a landing.
		run("e", "other", "bifrost-land", "Failed", map[string]any{"refusal": "refused: no CI run of abc passed", "refusal_id": "ci-not-green"}),
		run("f", "other", "bifrost-land", "Failed", map[string]any{"reason": "Failed"}),
		run("g", "other", "bifrost-land", "Succeeded", map[string]any{"outcome": "landed"}),
		// Neither CI nor landing.
		run("h", "delivery", "bifrost-deliver-platform", "Failed", nil),
		// Outside the window.
		row("pipeline_seen", day.From, map[string]any{"uid": "i", "kind": "ci", "pipeline": "bifrost-ci-platform", "result": "Failed",
			"started_at": ts(day.From.Add(-2 * time.Hour)), "completed_at": ts(day.From.Add(-time.Hour))}),
	}
	got := map[string]Reading{}
	for _, r := range ciFailedRunReadings(rows, day) {
		got[r.Labels["pipeline"]+"/"+r.Labels["class"]] = r
	}
	for k, want := range map[string]struct {
		v       float64
		samples int
	}{
		"bifrost-ci-platform/": {1, 3},
		"bifrost-ci-infra/":    {0, 1},
		"bifrost-land/refused": {1, 3},
		"bifrost-land/other":   {1, 3},
	} {
		r, ok := got[k]
		if !ok || r.Status != StatusOK || *r.Value != want.v || r.Samples != want.samples {
			t.Fatalf("%s: want %v of %d runs, got %+v", k, want.v, want.samples, r)
		}
	}
	if len(got) != 4 {
		t.Fatalf("a row per CI pipeline and two for landing, no delivery: %v", got)
	}

	// An empty window is unmeasured, not zero.
	if rs := ciFailedRunReadings(nil, day); len(rs) != 1 || rs[0].Status != StatusUnmeasured {
		t.Fatalf("no runs: %+v", rs)
	}
}

// land_outcomes read every refusal as unrecorded until 2026-12-11: the
// pipeline writes outcome only when it landed.
func TestLandOutcomesRefusalWithoutOutcome(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(time.Hour)
	rows := []eventlog.Row{row("pipeline_seen", at, map[string]any{"uid": "a", "pipeline": "bifrost-land", "result": "Failed",
		"refusal": "refused: superseded", "refusal_id": "superseded", "started_at": ts(at), "completed_at": ts(at.Add(time.Minute))})}
	for _, r := range landReadings(rows, day) {
		if r.Name == "land_outcomes" {
			if r.Labels["outcome"] != "refused" || r.Labels["reason"] != "superseded" || *r.Value != 1 {
				t.Fatalf("refused/superseded: %+v", r)
			}
			return
		}
	}
	t.Fatal("no land_outcomes")
}
