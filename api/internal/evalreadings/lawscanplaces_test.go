package evalreadings

import (
	"errors"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-12-06 I30: the places page reads the rows behind law_scan_<scan>; the
// sum of repos[].count must equal the reading's value for the same window.
func TestLawScanPlacesSameRecordsAsReading(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, Zone), 1)
	at := func(h int) string { return w.From.Add(time.Duration(h) * time.Hour).UTC().Format(time.RFC3339Nano) }
	place := func(file string, line int, kv ...string) map[string]any {
		m := map[string]any{"file": file, "line": float64(line)}
		for i := 0; i+1 < len(kv); i += 2 {
			m[kv[i]] = kv[i+1]
		}
		return m
	}
	rows := []eventlog.Row{
		// An older record of the same repository is not read.
		{Body: map[string]any{"scan": "words", "repo": "bifrost-platform", "commit": "old", "checked_at": at(4), "count": float64(9),
			"records": []any{place("x.go", 1, "clause", "LAW-1.4")}}},
		{Body: map[string]any{"scan": "words", "repo": "bifrost-platform", "commit": "c1", "rule": "2", "checked_at": at(5), "count": float64(3),
			"records": []any{place("api/a.go", 10, "clause", "LAW-1.4", "kind", "said", "commit", "abc"), place("console/b.ts", 0, "kind", "said")}}},
		{Body: map[string]any{"scan": "words", "repo": "bifrost-trade-infra", "commit": "c2", "checked_at": at(6), "count": float64(1),
			"records": []any{place("docs/c.md", 4, "clause", "LAW-6.2")}}},
		// Outside the window.
		{Body: map[string]any{"scan": "words", "repo": "bifrost-ui", "checked_at": w.To.Add(12 * time.Hour).UTC().Format(time.RFC3339Nano), "count": float64(5)}},
		{Body: map[string]any{"scan": "debt", "repo": "bifrost-platform", "checked_at": at(7), "count": float64(1),
			"records": []any{place("TECH_DEBT.md", 7, "ref", "TD-1", "kind", "k")}}},
	}
	owner := func(repo, p string) ([]string, bool, error) {
		if repo == "bifrost-trade-infra" {
			return nil, false, errors.New("no scan")
		}
		if p == "api/a.go" {
			return []string{"coordination", "audit"}, true, nil
		}
		return nil, false, nil
	}
	got := lawScanPlaces(rows, "words", "", w, owner)
	if got.Status != StatusOK || len(got.Repos) != 2 || len(got.Places) != 3 {
		t.Fatalf("got %+v", got)
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}
	rds, err := src.lawScanReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	sum := 0
	for _, r := range got.Repos {
		sum += r.Count
	}
	for _, rd := range rds {
		if rd.Name == "law_scan_words" && (rd.Value == nil || int(*rd.Value) != sum) {
			t.Fatalf("reading %v, places sum %d", rd.Value, sum)
		}
	}
	p0 := got.Places[0]
	if p0.Repo != "bifrost-platform" || p0.File != "api/a.go" || p0.Line != 10 || p0.Target != "LAW-1.4" || p0.Owner != "coordination,audit" || p0.Commit != "abc" {
		t.Fatalf("place 0 %+v", p0)
	}
	if got.Places[1].Target != "said" || got.Places[1].Owner != "unknown" {
		t.Fatalf("place 1 %+v", got.Places[1])
	}
	if got.Repos[0].Listed != 2 || !got.Repos[0].Truncated || got.Repos[1].OwnerNote == "" || got.Places[2].Owner != "unknown" {
		t.Fatalf("repos %+v places %+v", got.Repos, got.Places)
	}
	if d := lawScanPlaces(rows, "debt", "", w, owner); len(d.Places) != 1 || d.Places[0].Target != "TD-1" {
		t.Fatalf("debt %+v", d)
	}
	if one := lawScanPlaces(rows, "words", "bifrost-trade-infra", w, nil); len(one.Repos) != 1 || len(one.Places) != 1 {
		t.Fatalf("repo filter %+v", one)
	}
	if d := lawScanPlaces(rows, "debt", "", w, owner); d.Places[0].Ref != "TD-1" || got.Places[0].Ref != "" {
		t.Fatalf("ref %+v / %+v", d.Places[0], got.Places[0])
	}
	if none := lawScanPlaces(rows, "ui_api_direct", "", w, owner); none.Status != StatusUnmeasured || len(none.Places) != 0 {
		t.Fatalf("no record %+v", none)
	}
}

// 2026-12-08 m_01M9C31C8Y: ui_ scans keep the kind as target; the SDK page
// groups gaps by line from ref, which the place carries beside it.
func TestLawScanPlacesCarryRef(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, Zone), 1)
	rows := []eventlog.Row{{Body: map[string]any{"scan": "ui_routes_no_block", "repo": "bifrost-platform", "checked_at": w.From.Add(12 * time.Hour).UTC().Format(time.RFC3339Nano), "count": float64(2),
		"records": []any{
			map[string]any{"file": "config/domain-ownership.json", "line": float64(3), "kind": "route", "ref": "foundation: GET /api/v1/hosts/{host}/desired"},
			map[string]any{"file": "console/x.ts", "line": float64(1), "kind": "route"},
		}}}}
	got := lawScanPlaces(rows, "ui_routes_no_block", "", w, nil)
	if len(got.Places) != 2 || got.Places[0].Target != "route" || got.Places[0].Ref != "foundation: GET /api/v1/hosts/{host}/desired" || got.Places[1].Ref != "" {
		t.Fatalf("places %+v", got.Places)
	}
}

func TestLawScanTargetByScan(t *testing.T) {
	rec := map[string]any{"clause": "LAW-9.7", "ref": "TD-3", "kind": "k"}
	for scan, want := range map[string]string{"clause_refs": "LAW-9.7", "words": "LAW-9.7", "debt": "TD-3", "ui_api_direct": "k", "origin": "TD-3"} {
		if got := lawScanTarget(scan, rec); got != want {
			t.Errorf("%s: %q, want %q", scan, got, want)
		}
	}
	if got := lawScanTarget("label", map[string]any{"kind": "no-work"}); got != "no-work" {
		t.Errorf("label fallback %q", got)
	}
}
