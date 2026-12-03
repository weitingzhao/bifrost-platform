package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-11-30, the CI line: landing runs (bifrost-land) could not be measured
// from the readout (ci_run_* reads kind=ci only, and the cluster keeps landing
// runs 3 days). In the ledger outcome is there from 11-18 and refusal from
// 11-21; rerun and trailers were never copied by runfacts until a5031708, so a
// window without them must read unmeasured, not zero.
func TestLandReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC), 1)
	run := func(uid, repo string, secs int, extra map[string]any) eventlog.Row {
		start := day.From.Add(time.Hour)
		b := map[string]any{"uid": uid, "kind": "other", "pipeline": "bifrost-land", "repo": repo,
			"started_at": ts(start), "completed_at": ts(start.Add(time.Duration(secs) * time.Second))}
		for k, v := range extra {
			b[k] = v
		}
		return row("pipeline_seen", start, b)
	}
	old := []eventlog.Row{
		run("a", "bifrost-platform", 100, map[string]any{"outcome": "landed"}),
		run("b", "bifrost-platform", 300, map[string]any{"outcome": "refused", "refusal": "refused: no CI run of abc passed"}),
		run("c", "bifrost-trade-infra", 50, map[string]any{"outcome": "refused", "refusal": "refused: the branch is behind main and Gitea could not rebase it", "refusal_id": "rebase-conflict"}),
		run("d", "bifrost-trade-infra", 70, nil),
		// A CI run and a landing outside the window are not landings of the day.
		row("pipeline_seen", day.From, map[string]any{"uid": "e", "kind": "ci", "pipeline": "bifrost-ci-platform", "started_at": ts(day.From), "completed_at": ts(day.From.Add(time.Minute))}),
		row("pipeline_seen", day.From, map[string]any{"uid": "f", "pipeline": "bifrost-land", "repo": "x", "outcome": "landed", "started_at": ts(day.From.Add(-2 * time.Hour)), "completed_at": ts(day.From.Add(-time.Hour))}),
	}
	got := map[string]Reading{}
	key := func(r Reading) string {
		return r.Name + "|" + r.Labels["repo"] + r.Labels["outcome"] + "/" + r.Labels["reason"] + r.Labels["rerun"]
	}
	for _, r := range landReadings(old, day) {
		got[key(r)] = r
	}
	if r := got["land_run_p50_seconds|bifrost-platform/"]; r.Status != StatusTooFew || r.Samples != 2 {
		t.Fatalf("two runs are under the sample floor: %+v", r)
	}
	for k, want := range map[string]float64{
		"land_outcomes|landed/": 1, "land_outcomes|refused/ci-not-green": 1,
		"land_outcomes|refused/rebase-conflict": 1, "land_outcomes|unrecorded/": 1,
	} {
		if r := got[k]; r.Status != StatusOK || *r.Value != want {
			t.Fatalf("%s: %+v", k, r)
		}
	}
	if r := got["land_reruns|/"]; r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("no run carries rerun: unmeasured, not 0: %+v", r)
	}
	if r := got["land_trailers_added|/"]; r.Status != StatusUnmeasured {
		t.Fatalf("no run carries trailers: unmeasured: %+v", r)
	}

	// After the runfacts change: rerun and trailers counted, none read as no trailers added.
	now := []eventlog.Row{
		run("g", "bifrost-platform", 60, map[string]any{"outcome": "landed", "rerun": "ran", "trailers": "Change-Id"}),
		run("h", "bifrost-platform", 60, map[string]any{"outcome": "landed", "rerun": "none", "trailers": "none"}),
		run("i", "bifrost-platform", 60, map[string]any{"outcome": "landed", "rerun": "ran", "trailers": ""}),
	}
	got = map[string]Reading{}
	for _, r := range landReadings(now, day) {
		got[key(r)] = r
	}
	if r := got["land_reruns|/ran"]; r.Status != StatusOK || *r.Value != 2 {
		t.Fatalf("two reran: %+v", r)
	}
	if r := got["land_reruns|/none"]; r.Status != StatusOK || *r.Value != 1 {
		t.Fatalf("one did not: %+v", r)
	}
	if r := got["land_trailers_added|/"]; r.Status != StatusOK || *r.Value != 1 || r.Samples != 3 {
		t.Fatalf("one of three added trailers: %+v", r)
	}

	// An empty day: run time and outcomes unmeasured (the ledger had nothing), not zero.
	for _, r := range landReadings(nil, day) {
		if r.Status != StatusUnmeasured {
			t.Fatalf("empty day: %+v", r)
		}
	}
}

// 2026-12-03 (1-plan/I19): every refusal begins "refused:", so the reason
// taken before the first colon read "refused" for all of them; the reason is
// the admission id, from refusal_id or, for older runs, the matched text.
func TestLandRefusalID(t *testing.T) {
	for _, c := range []struct {
		body map[string]any
		want string
	}{
		{map[string]any{"refusal": "refused: could not read the pull request", "refusal_id": "gitea-read-failed"}, "gitea-read-failed"},
		{map[string]any{"refusal": "refused: CI of abc failed"}, "ci-red"},
		{map[string]any{"refusal": "something nobody listed"}, "other"},
		{map[string]any{"outcome": "landed"}, ""},
	} {
		if got := landRefusalID(c.body); got != c.want {
			t.Errorf("%v -> %q, want %q", c.body, got, c.want)
		}
	}
}
