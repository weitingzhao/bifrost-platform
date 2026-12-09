package evalreadings

import (
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-05, the metrics line's ruling on m_01M93Z68VN (option a):
// a ledger standard binds the map's ui-block check through map_check_ui_block,
// labels class and state, read only from the map's daily points. Points on
// 11-29 (no checks: kept before the map kept them) and 11-30, one after the
// window's end; the controls: a window before the first point, and a point
// that did not measure the class, both unmeasured rather than 0.
func TestMapCheckReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 7) // 11-24 06:00Z .. 12-01 06:00Z
	doc := `{"daily":[
		{"date":"2026-11-29","at":"2026-11-29T23:50:00Z"},
		{"date":"2026-11-30","at":"2026-11-30T23:50:00Z","checks":{"ui-block":{"registered":52,"live":51,"not_registered":1,"not_live":2,"problems":0}}},
		{"date":"2026-12-01","at":"2026-12-01T23:50:00Z","checks":{"ui-block":{"registered":52,"live":52,"not_registered":0,"not_live":0}}}]}`
	src := ledgerSource{mapStatus: func() ([]byte, error) { return []byte(doc), nil }}
	rs := src.mapCheckReadings(w)
	if len(rs) != 2 {
		t.Fatalf("one row per state: %+v", rs)
	}
	for i, want := range []struct {
		state string
		n     float64
	}{{"not_registered", 1}, {"not_live", 2}} {
		r := rs[i]
		if r.Name != "map_check_ui_block" || r.Labels["class"] != "ui-block" || r.Labels["state"] != want.state || r.Status != StatusOK || *r.Value != want.n || !strings.Contains(r.Note, "point of 2026-11-30") {
			t.Errorf("%s at the 11-30 point: %+v", want.state, r)
		}
	}
	early := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 1)
	if rs := src.mapCheckReadings(early); rs[0].Status != StatusUnmeasured || rs[0].Value != nil {
		t.Errorf("before the first point: %+v", rs[0])
	}
	old := ClosedWindow(time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC), 1) // ends 11-30 06:00Z: the 11-29 point
	if rs := src.mapCheckReadings(old); rs[0].Status != StatusUnmeasured || !strings.Contains(rs[0].Note, "did not measure class ui-block") {
		t.Errorf("a point without the class: %+v", rs[0])
	}
	// The metrics line's review (m_01M940WYKX): a map that stopped keeping
	// points must not report 11-30's counts for a window of 12-10.
	later := ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 1)
	if rs := src.mapCheckReadings(later); rs[0].Status != StatusUnmeasured || !strings.Contains(rs[0].Note, "last point (2026-12-01) is before the window") {
		t.Errorf("the last point before the window: %+v", rs[0])
	}
	if rs := (ledgerSource{}).mapCheckReadings(w); len(rs) != 2 || rs[1].Status != StatusUnmeasured {
		t.Errorf("no map status: %+v", rs)
	}
}

// Origin: 2026-12-09, m_01M9E97QA22CY41T75CXYEFMD2: the map line's standards bind map_off_map and
// map_unreviewed. Nothing to review is 0; no file at all, or a day kept before the scores, is not.
func TestMapScoreReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 11, 12, 0, 0, 0, time.UTC), 1) // 12-10 06:00Z .. 12-11 06:00Z
	for _, c := range []struct {
		score          string
		off, unreviewd *float64
	}{
		{`,"score":{"on_map":{"good":90,"of":100},"reviewed":{"good":7,"of":10}}`, count(10), count(3)},
		{`,"score":{"on_map":{"good":100,"of":100},"reviewed":{"good":0,"of":0}}`, count(0), count(0)},
		{`,"score":{"on_map":{"good":0,"of":0},"reviewed":null}`, nil, nil},
		{``, nil, nil},
	} {
		src := ledgerSource{mapStatus: func() ([]byte, error) {
			return []byte(`{"daily":[{"date":"2026-12-10","at":"2026-12-10T23:50:00Z"` + c.score + `}]}`), nil
		}}
		for i, want := range []*float64{c.off, c.unreviewd} {
			r := src.mapScoreReadings(w)[i]
			if (want == nil) != (r.Status == StatusUnmeasured) || want != nil && (r.Status != StatusOK || *r.Value != *want) {
				t.Errorf("%s: %+v", c.score, r)
			}
		}
		if rs := src.mapScoreReadings(ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 1)); rs[0].Value != nil {
			t.Errorf("a point after the window: %+v", rs[0])
		}
	}
	if rs := (ledgerSource{}).mapScoreReadings(w); rs[0].Status != StatusUnmeasured {
		t.Errorf("no map status: %+v", rs)
	}
}
