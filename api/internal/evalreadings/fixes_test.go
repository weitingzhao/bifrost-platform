package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-04, the audit's north-star R1 conclusion: rework after a
// release had no record (post_release_fixes always unmeasured); commits now
// may carry Fixes: <Change-Id> (infra 9b863f53). Landings in the window with
// one Fixes, with two, with a malformed one, with none, and one landed after
// the window.
func TestPostReleaseFixes(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(3 * time.Hour)
	land := func(sha string, done time.Time) eventlog.Row {
		return row("pipeline_seen", done, map[string]any{"pipeline": landPipeline, "repo": "bifrost-platform", "outcome": "landed",
			"landed_commit": sha, "completed_at": ts(done)})
	}
	cid := func(c byte) string { return "I" + strings.Repeat(string(c), 40) }
	msgs := map[string]string{
		"fx1": "fix: a\n\nFixes: " + cid('a') + "\nClaude-Session: local_plan\n",
		"fx2": "fix: b\n\nFixes: " + cid('b') + "\nFixes: " + cid('c') + "\nClaude-Session: local_other\n",
		"fx3": "fix: c\n\nFixes: see above\nClaude-Session: local_plan\n",
		"fx4": "feat: d\n\nClaude-Session: local_plan\n",
		"fx5": "fix: e\n\nFixes: " + cid('d') + "\nClaude-Session: local_plan\n",
	}
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	src := ledgerSource{
		read: func(_ context.Context, _, sha string) (string, bool, error) { return msgs[sha], true, nil },
		domainOf: func(s string) string {
			if s == "local_plan" {
				return "plan"
			}
			return ""
		},
	}
	runs := []eventlog.Row{land("fx1", at), land("fx2", at), land("fx3", at), land("fx4", at), land("fx5", day.To.Add(time.Hour))}
	rs := src.fixReadings(context.Background(), runs, day)
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["domain"]] = r
	}
	if r := got["plan"]; r.Status != StatusOK || *r.Value != 1 {
		t.Fatalf("plan: %+v", r)
	}
	if r := got[lineUnknown]; *r.Value != 1 || !strings.Contains(r.Note, cid('c')) || strings.Contains(r.Note, cid('d')) {
		t.Fatalf("unknown: %+v", r)
	}
	if len(got) != 2 || r0(rs).Definition.Version != FixesDefinitionVersion {
		t.Fatalf("readings: %+v", rs)
	}

	if rs := src.fixReadings(context.Background(), runs[3:4], day); rs[0].Value == nil || *rs[0].Value != 0 {
		t.Fatalf("no fix landed: measured 0, got %+v", rs[0])
	}
	early := ClosedWindow(fixesSince, 1)
	if rs := src.fixReadings(context.Background(), runs, early); rs[0].Status != StatusUnmeasured {
		t.Fatalf("before the trailer: %+v", rs[0])
	}
}

func r0(rs []Reading) Reading { return rs[0] }
