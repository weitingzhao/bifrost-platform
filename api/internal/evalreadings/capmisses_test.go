package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-06, the station asked for capability_misses for the
// #brief services-gaps block, which read not measured: the misses were
// recorded (agentrt/capmiss) but no reading counted them.
func TestCapMissReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 2)
	rows := []eventlog.Row{
		{Type: capMissType, Body: map[string]any{"query": "借算力", "harness": "claude"}},
		{Type: capMissType, Body: map[string]any{"query": "x", "harness": "claude"}},
		{Type: capMissType, Body: map[string]any{"query": "y", "harness": "codex"}},
		{Type: capMissType, Body: map[string]any{"query": "z"}},
		// 2026-12-06: the station's probes are not counted (events 376934, 378580).
		{Type: capMissType, Body: map[string]any{"query": "station probe 1", "harness": "claude"}},
		{Type: capMissType, Body: map[string]any{"query": "zzstation-x", "harness": "codex"}},
	}
	src := ledgerSource{ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
		if typ != capMissType || !from.Equal(w.From) || !to.Equal(w.To) {
			t.Fatalf("read %s [%v, %v)", typ, from, to)
		}
		return rows, nil
	}}
	rs, err := src.capMissReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]float64{"claude": 2, "codex": 1, "unknown": 1}
	if len(rs) != len(want) {
		t.Fatalf("%+v", rs)
	}
	for _, r := range rs {
		if r.Status != StatusOK || *r.Value != want[r.Labels["harness"]] || r.Note != "" {
			t.Errorf("%+v", r)
		}
	}
}

// Positive control of TestCapMissReadings: none in the window is a measured
// 0; a window that starts before the misses were recorded is unmeasured.
func TestCapMissReadingsEmptyAndEarly(t *testing.T) {
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, err := src.capMissReadings(ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 2))
	if err != nil || len(rs) != 1 || rs[0].Status != StatusOK || *rs[0].Value != 0 {
		t.Fatalf("%v %+v", err, rs)
	}
	rs, err = src.capMissReadings(ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 2))
	if err != nil || len(rs) != 1 || rs[0].Status != StatusUnmeasured {
		t.Fatalf("%v %+v", err, rs)
	}
}
