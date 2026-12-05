package evalreadings

import (
	"strings"
	"testing"
	"time"
)

// Origin: 2026-12-04, the map line's work order for TD-604: the server's
// imports around the domains' entries were counted by hand with go list;
// the map now keeps the count per day (daily[].server_bypass) and the
// foundation line binds S2 to it. A point from before the map counted it
// (no field), one inside the window, and one after the window's end.
func TestServerBypassReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1) // 12-04 06:00Z .. 12-05 06:00Z
	doc := `{"daily":[
		{"date":"2026-12-03","at":"2026-12-03T23:50:00Z","landing":{"rule":2}},
		{"date":"2026-12-04","at":"2026-12-04T23:50:00Z","server_bypass":{"rule":1,"package":"api/internal/server","total":19,
			"by_domain":{"approvals":14,"plan":2,"assembly":1,"delivery":1,"verification":1},"pairs":["a","b"]}},
		{"date":"2026-12-05","at":"2026-12-05T23:50:00Z","server_bypass":{"rule":1,"package":"api/internal/server","total":0,"by_domain":{},"pairs":[]}}
	]}`
	src := ledgerSource{mapStatus: func() ([]byte, error) { return []byte(doc), nil }}
	rs := src.serverBypassReadings(w)
	if len(rs) != 6 {
		t.Fatalf("want total + 5 domains, got %d: %+v", len(rs), rs)
	}
	if rs[0].Labels != nil || rs[0].Status != StatusOK || *rs[0].Value != 19 {
		t.Fatalf("total at the 12-04 point: %+v", rs[0])
	}
	got := map[string]float64{}
	for _, r := range rs[1:] {
		if r.Name != "server_assembly_bypass" || r.Status != StatusOK {
			t.Fatalf("domain row: %+v", r)
		}
		got[r.Labels["domain"]] = *r.Value
	}
	if got["approvals"] != 14 || got["plan"] != 2 || got["verification"] != 1 || len(got) != 5 {
		t.Fatalf("by domain: %v", got)
	}

	// A window before the map counted it: unmeasured, not 0.
	early := ClosedWindow(time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC), 1)
	if rs := src.serverBypassReadings(early); len(rs) != 1 || rs[0].Status != StatusUnmeasured || !strings.Contains(rs[0].Note, "no server_bypass point") {
		t.Fatalf("before the first point: %+v", rs)
	}
	// The end reached: total 0, no domain rows.
	late := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	if rs := src.serverBypassReadings(late); len(rs) != 1 || rs[0].Status != StatusOK || *rs[0].Value != 0 {
		t.Fatalf("at 0: %+v", rs)
	}
	// Origin: 2026-12-05, review of map_check_ui_block: the last point before
	// the end was taken even when it was older than the window, so a map that
	// stopped keeping points would report an old day's count as ok.
	stale := ClosedWindow(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), 1) // 12-07 .. 12-08, last point 12-05
	if rs := src.serverBypassReadings(stale); len(rs) != 1 || rs[0].Status != StatusUnmeasured || !strings.Contains(rs[0].Note, "before the window") {
		t.Fatalf("last point older than the window: %+v", rs)
	}
	if rs := (ledgerSource{}).serverBypassReadings(w); rs[0].Status != StatusUnmeasured {
		t.Fatalf("no map: %+v", rs)
	}
}
