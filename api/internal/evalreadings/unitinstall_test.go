package evalreadings

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

func installFixture(w Window, repo, unit, tree string, seconds int) unitInstallRow {
	return unitInstallRow{Repo: repo, Unit: unit, CompletedAt: w.From, Seconds: &seconds, Tree: &tree}
}

func installSource(t *testing.T, w Window, rows []unitInstallRow) ledgerSource {
	t.Helper()
	return ledgerSource{
		latestByKey: func(string, string, time.Time) ([]eventlog.Row, error) { return nil, nil },
		ofType:      func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil },
		unitInstalls: func(from, to time.Time) ([]unitInstallRow, error) {
			if !from.Equal(w.From) || !to.Equal(w.To) {
				t.Fatalf("installation window = %s..%s, want %+v", from, to, w)
			}
			return rows, nil
		},
	}
}

// Origin: LANE-METRICSUNIT, 2026-12-04: installation readings must distinguish
// hit/miss/off from uninstrumented units and use completion in [from, to).
func TestUnitInstallReadingsFromRows(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	var rows []unitInstallRow
	for i := 0; i < 10; i++ {
		tree := "hit"
		if i >= 6 {
			tree = "miss"
		}
		rows = append(rows, installFixture(w, "r", "console", tree, i+1))
	}
	// off belongs in durations and errors but in neither side of the ratio.
	off := installFixture(w, "r", "console", "off", 100)
	errno := "-116"
	off.Errno = &errno
	rows = append(rows, off, installFixture(w, "r", "console", "off", 200))
	null := off
	null.Tree = nil
	before, after := off, off
	before.CompletedAt, after.CompletedAt = w.From.Add(-time.Nanosecond), w.To
	rows = append(rows, null, before, after,
		installFixture(w, "r", "other", "off", 3),
		installFixture(w, "s", "console", "off", 4))
	rs, err := installSource(t, w, rows).readings(w)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		if !strings.HasPrefix(r.Name, "ci_unit_") {
			continue
		}
		got[r.Name+"/"+r.Labels["repo"]+"/"+r.Labels["unit"]+"/"+r.Labels["errno"]] = r
		if r.Definition.Version != "1" || r.Definition.Source != "agentrt.unit_run" || r.Definition.Code != "api/internal/evalreadings/unitinstall.go" || r.Definition.Rule == "" || r.Provenance != "system" || r.Window != w {
			t.Fatalf("missing definition or provenance: %+v", r)
		}
	}
	if len(got) != 6 {
		t.Fatalf("grouped readings: %+v", got)
	}
	check := func(key, unit, status string, samples, floor int, value float64) {
		t.Helper()
		r := got[key]
		if r.Unit != unit || r.Status != status || r.Samples != samples || r.MinSamples != floor {
			t.Fatalf("%s: %+v", key, r)
		}
		if status == StatusOK {
			if r.Value == nil || *r.Value != value {
				t.Fatalf("%s: %+v, want %v", key, r, value)
			}
		} else if r.Value != nil {
			t.Fatalf("%s must not give a value: %+v", key, r)
		}
	}
	check("ci_unit_install_p50_seconds/r/console/", "seconds", StatusOK, 12, MinSamples, 6.5)
	check("ci_unit_install_p50_seconds/r/other/", "seconds", StatusTooFew, 1, MinSamples, 0)
	check("ci_unit_install_p50_seconds/s/console/", "seconds", StatusTooFew, 1, MinSamples, 0)
	check("ci_unit_shared_tree_hit_ratio/r//", "ratio", StatusOK, 10, RatioMinSamples, .6)
	check("ci_unit_shared_tree_hit_ratio/s//", "ratio", StatusUnmeasured, 0, RatioMinSamples, 0)
	check("ci_unit_install_errors///-116", "count", StatusOK, 1, 0, 1)
}

// Origin: LANE-METRICSUNIT, 2026-12-04: no errno is a measured zero only
// with instrumented rows; small denominators and missing durations give no value.
func TestUnitInstallEmptyZeroAndFloors(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	r := installFixture(w, "r", "u", "hit", 0)
	null := r
	null.Tree = nil
	missing := r
	missing.Seconds = nil
	for _, tc := range []struct {
		name             string
		rows             []unitInstallRow
		p50, hit, errors string
	}{
		{"empty", nil, StatusUnmeasured, StatusUnmeasured, StatusUnmeasured},
		{"null tree", []unitInstallRow{null}, StatusUnmeasured, StatusUnmeasured, StatusUnmeasured},
		{"one hit", []unitInstallRow{r}, StatusTooFew, StatusTooFew, StatusOK},
		{"missing seconds", []unitInstallRow{missing}, StatusUnmeasured, StatusTooFew, StatusOK},
		{"floors", []unitInstallRow{r, r, r, r, r, r, r, r, r, r}, StatusOK, StatusOK, StatusOK},
	} {
		t.Run(tc.name, func(t *testing.T) {
			rs, err := installSource(t, w, tc.rows).unitInstallReadings(w)
			if err != nil || len(rs) != 3 {
				t.Fatalf("%+v %v", rs, err)
			}
			for i, status := range []string{tc.p50, tc.hit, tc.errors} {
				if rs[i].Status != status || (status != StatusOK && rs[i].Value != nil) {
					t.Fatalf("reading %d: %+v, want %s", i, rs[i], status)
				}
			}
			if tc.errors == StatusOK && (rs[2].Value == nil || *rs[2].Value != 0) {
				t.Fatalf("zero errors: %+v", rs[2])
			}
			if tc.errors == StatusUnmeasured && rs[2].Note == "" {
				t.Fatal("no measurement must explain why")
			}
		})
	}
	for _, r := range mustInstallReadings(t, ledgerSource{}, w) {
		if r.Status != StatusUnmeasured || r.Note == "" {
			t.Fatalf("missing reader: %+v", r)
		}
	}
	wantErr := errors.New("read failed")
	s := ledgerSource{unitInstalls: func(time.Time, time.Time) ([]unitInstallRow, error) { return nil, wantErr }}
	if _, err := s.unitInstallReadings(w); !errors.Is(err, wantErr) {
		t.Fatalf("read failure = %v", err)
	}
}

func mustInstallReadings(t *testing.T, s ledgerSource, w Window) []Reading {
	t.Helper()
	rs, err := s.unitInstallReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	return rs
}

// Origin: LANE-METRICSUNIT, 2026-12-04: all three names must remain visible
// without a ledger, including one point per closed day in series=day.
func TestUnitInstallHandlerNamesAndDailySeries(t *testing.T) {
	now := func() time.Time { return time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC) }
	names := []string{"ci_unit_install_p50_seconds", "ci_unit_shared_tree_hit_ratio", "ci_unit_install_errors"}
	h := Handler(nil, nil, Lookups{}, now)
	for _, series := range []bool{false, true} {
		query := "/api/v1/readings/evaluation?days=2&name=" + strings.Join(names, ",")
		if series {
			query += "&series=day"
		}
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, query, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%d %s", rec.Code, rec.Body.String())
		}
		var body struct {
			Readings []Reading `json:"readings"`
		}
		if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		counts := map[string]int{}
		for _, r := range body.Readings {
			counts[r.Name]++
			if r.Status != StatusUnmeasured || !strings.Contains(r.Note, "event ledger") || (series && r.Window.Days != 1) {
				t.Fatalf("missing database: %+v", r)
			}
		}
		want := 1
		if series {
			want = 2
		}
		for _, name := range names {
			if counts[name] != want {
				t.Fatalf("%s: %v", name, counts)
			}
		}
	}
}
