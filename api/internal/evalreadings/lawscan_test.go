package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, the four law scanners (infra scripts/laws/) ran by hand
// and kept no record. Per scan: each repository's latest record in the window
// counts, an earlier one is replaced, one checked before the window is
// ignored, a commit behind the universe is named stale, and a scan with no
// record is unmeasured, not zero.
func TestLawScanReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 1)
	posted := day.To.Add(time.Hour)
	const cA, cB = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	h := func(n int) time.Time { return day.From.Add(time.Duration(n+8) * time.Hour) }
	rec := func(scan, repo string, at time.Time, commit, uni string, n int) eventlog.Row {
		return row("law.scan.recorded", posted, map[string]any{
			"scan": scan, "repo": repo, "commit": commit, "platform_universe_commit": uni, "rule": "debt_scan.py 1",
			"count": float64(n), "checked_at": ts(at),
		})
	}
	rows := []eventlog.Row{
		rec("debt", "infra", h(1), cA, cA, 9), // replaced by the later one
		rec("debt", "infra", h(2), cA, cA, 4),
		rec("debt", "platform", h(1), cA, cB, 3),                // stale
		rec("debt", "ui", day.From.Add(-time.Hour), cA, cA, 50), // before the window
		rec("origin", "infra", h(1), cA, cA, 0),
	}
	src := ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
		if typ != "law.scan.recorded" {
			t.Fatalf("read %s", typ)
		}
		return rows, nil
	}}
	rs, err := src.lawScanReadings(day)
	if err != nil || len(rs) != len(lawScans) {
		t.Fatalf("readings %d, %v", len(rs), err)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Name] = r
		if r.Definition.Version != LawScanDefinitionVersion {
			t.Errorf("%s version %q", r.Name, r.Definition.Version)
		}
	}
	d := by["law_scan_debt"]
	if !strings.Contains(d.Definition.Rule, "The label stale names") {
		t.Fatalf("rule does not say what stale means: %s", d.Definition.Rule)
	}
	if d.Status != StatusOK || *d.Value != 7 || d.Samples != 3 || d.Labels["by_repo"] != "infra 4, platform 3" || d.Labels["stale"] != "platform" {
		t.Fatalf("debt: %+v", d)
	}
	if o := by["law_scan_origin"]; o.Status != StatusOK || *o.Value != 0 || o.Definition.Counts != CountsFlow || d.Definition.Counts != CountsStock {
		t.Fatalf("a scan that found nothing is 0, measured: %+v", o)
	}
	for _, name := range []string{"law_scan_label", "law_scan_clause_refs", "law_scan_words", "law_scan_owner_law"} {
		if r := by[name]; r.Status != StatusUnmeasured || r.Value != nil || r.Note == "" {
			t.Fatalf("%s with no record is unmeasured: %+v", name, r)
		}
	}
}

// Origin: 2026-12-03, audit (sha256:c47f076b1e13…) found window 12-02 of
// law_scan_origin read as 12-02's commits while it counts 12-01's, and the
// first fix called origin and label a state of main: they count a day's
// commits (git log --since/--until), the other three main's head.
func TestLawScanDefinitionSaysWhatItCounts(t *testing.T) {
	for scan, want := range map[string]string{"origin": "commits of D-1", "label": "commits of D-1", "debt": "A stock", "clause_refs": "A stock", "words": "A stock", "owner_law": "A stock", "ui_api_direct": "A stock"} {
		if got := lawScanWhat(scan); !strings.Contains(got, want) {
			t.Fatalf("%s: %q lacks %q", scan, got, want)
		}
	}
}

// Origin: same day; the scanner now sends the span a flow scan read. A
// label record checked after midnight whose span is the window's day lands
// in that day, and one whose span is the day before does not, though its
// checked_at is inside the window.
func TestLawScanFlowRecordPlacedBySpan(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	const c = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	rec := func(since time.Time, at time.Time, n int) eventlog.Row {
		return row("law.scan.recorded", at, map[string]any{"scan": "label", "repo": "infra", "commit": c, "rule": "label 5",
			"count": float64(n), "checked_at": ts(at), "since": ts(since), "until": ts(since.Add(24 * time.Hour))})
	}
	rows := []eventlog.Row{
		rec(day.From, day.To.Add(30*time.Minute), 6),                      // the window's day, checked after it
		rec(day.From.Add(-24*time.Hour), day.From.Add(30*time.Minute), 9), // the day before, checked inside the window
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}
	rs, _ := src.lawScanReadings(day)
	for _, r := range rs {
		if r.Name == "law_scan_label" && (r.Value == nil || *r.Value != 6) {
			t.Fatalf("label %+v", r)
		}
	}
}

// 2026-12-09, SDK line (m_01M9DXKX6C): the 00:30 run's stock records showed
// main at the end of the day before, yet read only once their own day had
// ended. A stock record of the night lands in the day before, in summer time
// too (the job is a fixed UTC time); one from 03:00 on stays in its own day;
// a flow record without a span is not moved.
func TestLawScanStockOfTheNightIsTheDayBefores(t *testing.T) {
	for _, now := range []time.Time{time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), time.Date(2026, 7, 9, 12, 0, 0, 0, time.UTC)} {
		day := ClosedWindow(now, 1)
		job := time.Date(now.Year(), now.Month(), now.Day(), 6, 30, 0, 0, time.UTC)
		rec := func(scan, repo string, at time.Time, n int) eventlog.Row {
			return row("law.scan.recorded", at, map[string]any{"scan": scan, "repo": repo, "rule": "1", "count": float64(n), "checked_at": ts(at)})
		}
		rows := []eventlog.Row{
			rec("debt", "a", job.AddDate(0, 0, -1), 100),   // the night before's: the day before that
			rec("debt", "a", day.From.Add(3*time.Hour), 7), // by hand in the day: replaced
			rec("debt", "a", job, 5),                       // this night's: the window's
			rec("debt", "b", day.From.Add(3*time.Hour), 2), // by hand, 03:00: its own day
			rec("debt", "c", day.To.Add(3*time.Hour), 50),  // 03:00 the day after: not the window's
			rec("origin", "a", job, 9),                     // flow without a span: its own day
			rec("origin", "b", job.AddDate(0, 0, -1), 4),
		}
		rs, err := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}.lawScanReadings(day)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range rs {
			if want, ok := map[string]float64{"law_scan_debt": 7, "law_scan_origin": 4}[r.Name]; ok && (r.Value == nil || *r.Value != want) {
				t.Fatalf("%s %s: %+v", now, r.Name, r)
			}
		}
	}
}

// 2026-12-05, LANE-BLOCK-REGISTRY: ZONE-2's s1 and s2 had no reading; the
// four counts of scripts/ui-blocks/scan.py come in as law-scan records and
// read like the law scans, summed over repositories (console and bifrost-ui
// both write /api/v1).
func TestLawScanUIReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	const c = "cccccccccccccccccccccccccccccccccccccccc"
	at := ts(day.From.Add(12 * time.Hour))
	rec := func(scan, repo string, n int) eventlog.Row {
		return row("law.scan.recorded", day.To, map[string]any{"scan": scan, "repo": repo, "commit": c, "rule": "1", "count": float64(n), "checked_at": at})
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{rec("ui_api_direct", "bifrost-platform", 299), rec("ui_api_direct", "bifrost-ui", 6), rec("ui_layer_order", "bifrost-platform", 0)}, nil
	}}
	rs, err := src.lawScanReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Name] = r
	}
	if r := by["law_scan_ui_api_direct"]; r.Status != StatusOK || *r.Value != 305 || r.Labels["by_repo"] != "bifrost-platform 299, bifrost-ui 6" || !strings.Contains(r.Definition.Source, "scripts/ui-blocks/scan.py") {
		t.Fatalf("ui_api_direct: %+v", r)
	}
	if r := by["law_scan_ui_layer_order"]; r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("a measured 0: %+v", r)
	}
	if r := by["law_scan_ui_api_imports"]; r.Status != StatusUnmeasured {
		t.Fatalf("no record is unmeasured: %+v", r)
	}
}

// Same day, the metrics line's terms for the four: each is a law scan (a
// stock, not a flow), says what it counts, and with no record in the window
// reads unmeasured, never 0.
func TestLawScanUINamesUnmeasuredWithoutRecords(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, err := src.lawScanReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Name] = r
	}
	for _, scan := range []string{"ui_skill_ungenerated", "ui_api_direct", "ui_api_imports", "ui_layer_inverted", "ui_layer_unset", "ui_layer_order", "ui_hardcoded_ids", "ui_block_lacks", "ui_block_asks_guessed", "ui_block_standard", "ui_widgets_outside", "ui_trade_widgets", "ui_routes_no_block", "ui_events_unseen", "ui_events_off_register", "ui_readings_no_block", "ui_routes_no_tool", "ui_blocks_no_summary", "ui_skills_dangling", "ui_code_copied", "ui_api_copied", "ui_page_logic", "ui_ledger_counts"} {
		if lawFlowScans[scan] {
			t.Errorf("%s counted as a flow", scan)
		}
		r, ok := by["law_scan_"+scan]
		if !ok || r.Status != StatusUnmeasured || r.Value != nil || r.Unit != "count" {
			t.Errorf("%s: %+v", scan, r)
		}
		if !strings.Contains(r.Definition.Rule, "ZONE-2") || !strings.Contains(r.Definition.Rule, "universe commit") {
			t.Errorf("%s does not say what it counts: %s", scan, r.Definition.Rule)
		}
	}
}

// 2026-12-08, Brief spec 5a: a layer card reads wired of all, so a ui_ scan
// sends of, what it looked at; the reading sums it as the label of only when
// every repository's record has one (sdk-widget-shell/I15).
func TestLawScanOfLabel(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	const c = "cccccccccccccccccccccccccccccccccccccccc"
	at := ts(day.From.Add(12 * time.Hour))
	rec := func(scan, repo string, n int, of any) eventlog.Row {
		b := map[string]any{"scan": scan, "repo": repo, "commit": c, "rule": "1", "count": float64(n), "checked_at": at}
		if of != nil {
			b["of"] = of
		}
		return row("law.scan.recorded", day.To, b)
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{rec("ui_events_unseen", "bifrost-platform", 44, float64(54)),
			rec("ui_api_direct", "bifrost-platform", 3, float64(10)), rec("ui_api_direct", "bifrost-ui", 1, nil)}, nil
	}}
	rs, err := src.lawScanReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Name] = r
	}
	if r := by["law_scan_ui_events_unseen"]; *r.Value != 44 || r.Labels["of"] != "54" {
		t.Fatalf("of: %+v", r)
	}
	if _, ok := by["law_scan_ui_api_direct"].Labels["of"]; ok {
		t.Fatalf("a repository without of leaves the label out: %+v", by["law_scan_ui_api_direct"].Labels)
	}
}
