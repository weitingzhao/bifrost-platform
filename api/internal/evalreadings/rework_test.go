package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-09, the station (m_01M9CQERQ8) found post_release_fixes 0
// on 303 commits because no author wrote a Fixes trailer; 12-audit chose a
// count the system makes itself (m_01M9CQJ6ME). K1 reaches PROD with the
// deploy naming its own commit; K3 rides along with that deploy (landed
// before the commit it names); K2 never reaches PROD; unassigned is no key;
// a commit 30h after K1's first PROD is past the 24h. Version 2 (12-audit
// m_01M9CS3171): c2 changes a file K1's first batch (c1) changed and
// counts; c7 changes no file of K3's first batch (c0) and stays in
// upper_bound only.
func TestPostReleaseRework(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC), 2)
	t0 := w.From.Add(2 * time.Hour)
	land := func(sha string, at time.Time) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": landPipeline, "repo": "bifrost-platform", "outcome": "landed",
			"landed_commit": sha, "completed_at": ts(at)})
	}
	prod := func(sha string, at time.Time) eventlog.Row {
		return row("release.deploy.finished", at, map[string]any{"env": "prod", "change": "succeeded", "repo": "bifrost-platform", "sha": sha})
	}
	msgs := map[string]string{
		"c0": "a\n\nWork: K3\nClaude-Session: local_plan\n",
		"c1": "b\n\nWork: K1\nClaude-Session: local_plan\n",
		"c2": "c\n\nWork: K1\nClaude-Session: local_plan\n",
		"c3": "d\n\nWork: K1\nClaude-Session: local_plan\n",
		"c4": "e\n\nWork: K2\nClaude-Session: local_plan\n",
		"c5": "f\n\nWork: unassigned\nClaude-Session: local_plan\n",
		"c7": "g\n\nWork: K3\nClaude-Session: local_other\n",
	}
	paths := map[string][]string{
		"c0": {"api/k3.go"}, "c1": {"api/k1.go", "api/shared.go"}, "c2": {"api/k1.go"}, "c7": {"console/k3.ts"},
	}
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	commitFilesCache.Range(func(k, _ any) bool { commitFilesCache.Delete(k); return true })
	src := ledgerSource{
		read: func(_ context.Context, _, sha string) (string, bool, error) { return msgs[sha], true, nil },
		commitFiles: func(_ context.Context, _, sha string) ([]string, bool, bool, error) {
			return paths[sha], false, true, nil
		},
		domainOf: func(s string) string {
			if s == "local_plan" {
				return "plan"
			}
			return ""
		},
	}
	runs := []eventlog.Row{
		land("c0", t0.Add(-time.Hour)), land("c1", t0), land("c2", t0.Add(5*time.Hour)), land("c3", t0.Add(31*time.Hour)),
		land("c4", t0.Add(2*time.Hour)), land("c5", t0.Add(3*time.Hour)), land("c7", t0.Add(2*time.Hour)),
	}
	deploys := []eventlog.Row{prod("c1", t0.Add(time.Hour)), prod("gone", t0.Add(4*time.Hour))}
	rs := src.reworkReadings(context.Background(), runs, deploys, w)
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["domain"]] = r
	}
	// c2 (K1, 4h after, same file as c1) counts for plan; c7 (K3 carried
	// along, 1h after) touches no file of c0: upper_bound only.
	if r := got["plan"]; r.Status != StatusOK || r.Value == nil || *r.Value != 1 || r.Labels["upper_bound"] != "1" || r.Labels["landed"] != "6" {
		t.Fatalf("plan: %+v", r)
	}
	if r := got[lineUnknown]; r.Value == nil || *r.Value != 0 || r.Labels["upper_bound"] != "1" || r.Labels["landed"] != "1" {
		t.Fatalf("unknown: %+v", r)
	}
	n := rs[0].Note
	if len(got) != 2 || !strings.Contains(n, "reworked Work keys: K1") || strings.Contains(n, "K3,") || !strings.Contains(n, "1 prod deploys name a commit not landed") {
		t.Fatalf("readings %+v", rs)
	}
	if rs[0].Definition.Version != ReworkDefinitionVersion {
		t.Fatalf("version %+v", rs[0].Definition)
	}

	// Nothing deployed: a measured 0, not unmeasured.
	if rs := src.reworkReadings(context.Background(), runs, nil, w); len(rs) != 1 || rs[0].Status != StatusOK || *rs[0].Value != 0 {
		t.Fatalf("no deploy: %+v", rs)
	}
}
