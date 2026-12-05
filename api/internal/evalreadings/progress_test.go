package evalreadings

import (
	"context"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, the audit line's v2 definition: progress is read from
// the map's daily clause counts and the Work trailers of landed commits
// once the plan tree stopped. Points on 11-22, 11-23 (window start is 11-24
// 06:00Z), 11-27, 11-30 and one after the window's end; and a lane with
// commits in the window, one stopped for 10 days, and unassigned work.
func TestProgressReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 7) // 11-24 06:00Z .. 12-01 06:00Z
	pt := func(date string, landed int) string {
		return fmt.Sprintf(`{"date":%q,"at":"%sT23:50:00Z","landing":{"rule":2,"total_clauses":120,"exempt":20,"landed":%d,"unlanded":%d}}`, date, date, landed, 100-landed)
	}
	doc := `{"daily":[` + strings.Join([]string{pt("2026-11-22", 30), pt("2026-11-23", 40), `{"date":"2026-11-25","at":"2026-11-25T23:50:00Z"}`,
		pt("2026-11-27", 50), pt("2026-11-30", 60), pt("2026-12-01", 99)}, ",") + `]}`
	src := ledgerSource{mapStatus: func() ([]byte, error) { return []byte(doc), nil }}
	rs := src.lawLandingReadings(w)
	if rs[0].Name != "law_landing_ratio" || *rs[0].Value != 0.6 {
		t.Fatalf("ratio at the 11-30 point: %+v", rs[0])
	}
	// 7 days before the end: the 11-23 point (40); 60-40 over 7 days, 40 left.
	if rs[1].Name != "law_landing_eta_days" || *rs[1].Value != 14 {
		t.Fatalf("eta: %+v", rs[1])
	}
	if rs[2].Name != "law_landings_added" || *rs[2].Value != 20 || !strings.Contains(rs[2].Note, "2026-11-27 +10, 2026-11-30 +10") {
		t.Fatalf("added: %+v", rs[2])
	}
	// Origin: 2026-12-05, review of map_check_ui_block: a window after the
	// map's last point read that older day's counts as ok.
	stale := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1) // last point 12-01
	if rs := src.lawLandingReadings(stale); rs[0].Status != StatusUnmeasured || !strings.Contains(rs[0].Note, "before the window") {
		t.Fatalf("last point older than the window: %+v", rs[0])
	}
	// Points kept before the map split by domain: unmeasured, not 0.
	if rs[3].Name != "law_landing_by_domain" || rs[3].Status != StatusUnmeasured || !strings.Contains(rs[3].Note, "no split by domain") {
		t.Fatalf("a point with no split: %+v", rs[3])
	}
	early := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 1)
	if rs := src.lawLandingReadings(early); rs[0].Status != StatusUnmeasured {
		t.Fatalf("before the first point: %+v", rs[0])
	}

	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	d := func(days float64) time.Time { return w.To.Add(-time.Duration(days * 24 * float64(time.Hour))) }
	land := func(commit string, at time.Time) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-land", "repo": "bifrost-platform", "outcome": "landed",
			"landed_commit": commit, "completed_at": ts(at)})
	}
	msgs := map[string]string{"a": "Work: LANE-A, TD-9\nClaude-Session: local_x", "b": "Work: LANE-A\nClaude-Session: local_y",
		"c": "Work: LANE-OLD", "u": "Work: unassigned"}
	read := func(_ context.Context, _, sha string) (string, bool, error) { return "s\n\n" + msgs[sha] + "\n", true, nil }
	ls := ledgerSource{read: read, domainOf: func(s string) string {
		if s == "local_x" {
			return "plan"
		}
		return ""
	}}
	runs := []eventlog.Row{land("a", d(1)), land("b", d(2)), land("c", d(10)), land("u", d(3)), land("a", d(40))}
	got := map[string]Reading{}
	for _, r := range ls.laneReadings(context.Background(), runs, w) {
		got[r.Name+" "+r.Labels["lane"]] = r
	}
	if r := got["lane_commits LANE-A"]; *r.Value != 2 || r.Note != "by domain: plan 1, unknown 1" {
		t.Fatalf("LANE-A: %+v", r)
	}
	if r := got["lane_commits TD-9"]; *r.Value != 1 {
		t.Fatalf("TD-9: %+v", r)
	}
	if _, ok := got["lane_commits LANE-OLD"]; ok {
		t.Fatal("LANE-OLD landed before the window")
	}
	if r := got["lane_last_commit_age_days LANE-OLD"]; *r.Value != 10 || !strings.HasPrefix(r.Note, "stopped") {
		t.Fatalf("stopped lane: %+v", r)
	}
	if r := got["lane_last_commit_age_days LANE-A"]; *r.Value != 1 || r.Note != "" {
		t.Fatalf("live lane: %+v", r)
	}
	if _, ok := got["lane_last_commit_age_days unassigned"]; ok {
		t.Fatal("unassigned has no age")
	}
}

// Origin: 2026-12-01, the audit line found unknown held 43% of
// line_owner_asks; a split with more than 20% unknown says so.
func TestLineUnknownShares(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 1)
	list := []Reading{
		{Name: "line_owner_asks", Labels: map[string]string{"domain": "plan"}, Samples: 6},
		{Name: "line_owner_asks", Labels: map[string]string{"domain": lineUnknown}, Samples: 4},
		{Name: "line_ci_success_ratio", Labels: map[string]string{"domain": "plan"}, Samples: 9},
		{Name: "line_ci_success_ratio", Labels: map[string]string{"domain": lineUnknown}, Samples: 1},
	}
	out := lineUnknownShares(list, w)
	if !strings.Contains(out[0].Note, "unreliable") || strings.Contains(out[2].Note, "unreliable") {
		t.Fatalf("notes: %+v", out[:4])
	}
	shares := map[string]Reading{}
	for _, r := range out[4:] {
		shares[r.Labels["reading"]] = r
	}
	if *shares["line_owner_asks"].Value != 0.4 || *shares["line_ci_success_ratio"].Value != 0.1 || shares["line_owner_wait_p50_seconds"].Status != StatusUnmeasured {
		t.Fatalf("shares: %+v", shares)
	}
}

// Origin: the audit's ask 2026-12-01 (ISSUE-20): the map keeps landing.by_domain from platform 2cc7f75b; each domain
// reads landed / (landed + unlanded), a clause shared by domains counts in each (they add up past the total), and
// unknown / unassigned are listed as they are.
func TestLandingByDomain(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	doc := `{"daily":[{"date":"2026-12-02","at":"2026-12-02T23:50:00Z","landing":{"rule":2,"total_clauses":120,"exempt":20,"landed":60,"unlanded":40,
	"by_domain":{"metrics":{"landed":3,"unlanded":1,"by_kind":{"answer":2,"do":1}},"plan":{"landed":58,"unlanded":30},"unassigned":{"landed":0,"unlanded":9},"unknown":{"landed":1,"unlanded":0}}}}]}`
	src := ledgerSource{mapStatus: func() ([]byte, error) { return []byte(doc), nil }}
	got := map[string]Reading{}
	for _, r := range src.lawLandingReadings(w) {
		if r.Name == "law_landing_by_domain" {
			got[r.Labels["domain"]] = r
		}
	}
	if len(got) != 4 {
		t.Fatalf("domains: %+v", got)
	}
	if r := got["metrics"]; *r.Value != 0.75 || r.Samples != 4 || r.Definition.Version != LandingByDomainDefinitionVersion || !strings.Contains(r.Note, "by kind: answer 2, do 1") {
		t.Fatalf("metrics: %+v", r)
	}
	if r := got["unassigned"]; *r.Value != 0 || r.Status != StatusOK {
		t.Fatalf("unassigned is listed as it is: %+v", r)
	}
	if r := got["unknown"]; *r.Value != 1 {
		t.Fatalf("unknown: %+v", r)
	}
}
