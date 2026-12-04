package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-03, the workforce view (station I41) asks how the domains
// work together, by (from domain, to domain), and the readout had only
// seat-blind ask readings. One window holds: two notes and an answered ask
// from coordination to station, a handover from the Owner to coordination, an
// open ask from an unrostered thread to station sent before the window but
// within the 7-day look-back, and an open ask from coordination to station in
// the window. The control: a letter after the window's end is not counted.
// Version 2 (same day): a letter's envelope type splits the letters (none
// without one), a work order is counted on its edge, and the status board's
// notices are counted apart by receiving domain, not as an edge.
func TestEdgeReadings(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 2, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC)}
	at := day.From.Add(time.Hour)
	replied := at.Add(time.Hour)
	rows := []letterRow{
		{ID: "m1", From: "thread:local_c", To: "thread:local_s", Kind: "note", At: at},
		{ID: "m2", From: "thread:local_c", To: "thread:local_s", Kind: "note", At: at},
		{From: "controller", To: "thread:local_s", Kind: "note", At: at},
		{From: "thread:local_c", To: "thread:local_s", Kind: "ask", At: at, Replied: &replied},
		{From: "owner", To: "thread:local_c", Kind: "handover", At: at},
		{From: "thread:local_x", To: "thread:local_s", Kind: "ask", At: day.From.Add(-48 * time.Hour)},
		{From: "thread:local_c", To: "thread:local_s", Kind: "ask", At: day.To.Add(-2 * time.Hour)},
		{From: "thread:local_c", To: "thread:local_s", Kind: "note", At: day.To.Add(time.Minute)},
	}
	var asked [2]time.Time
	src := ledgerSource{
		letters: func(from, to time.Time) ([]letterRow, error) { asked = [2]time.Time{from, to}; return rows, nil },
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ != "message_posted" {
				t.Fatalf("read %s", typ)
			}
			return []eventlog.Row{{Body: map[string]any{"message_id": "m1", "type": "deliver"}},
				{Body: map[string]any{"message_id": "m2", "type": "task", "work_order": true}}}, nil
		},
		domainOf: func(s string) string {
			return map[string]string{"local_c": "coordination", "local_s": "station"}[s]
		},
	}
	rs, err := src.edgeReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	if !asked[0].Equal(day.To.Add(-askLookBack)) || !asked[1].Equal(day.To) {
		t.Fatalf("read %v", asked)
	}
	got := map[string]float64{}
	for _, r := range rs {
		got[r.Name+"|"+r.Labels["from"]+"|"+r.Labels["to"]+"|"+r.Labels["kind"]+r.Labels["type"]] = *r.Value
	}
	want := map[string]float64{
		"domain_edge_letters|coordination|station|notedeliver":      1,
		"domain_edge_letters|coordination|station|notetask":         1,
		"domain_edge_letters|coordination|station|asknone":          2,
		"domain_edge_letters|owner|coordination|handovernone":       1,
		"domain_edge_work_orders|coordination|station|":             1,
		"domain_edge_controller_letters||station|":                  1,
		"domain_edge_open_asks|coordination|station|":               1,
		"domain_edge_open_asks|unknown|station|":                    1,
		"domain_edge_open_ask_oldest_seconds|coordination|station|": 7200,
		"domain_edge_open_ask_oldest_seconds|unknown|station|":      3 * 24 * 3600,
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s = %v, want %v (all %v)", k, got[k], v, got)
		}
	}
}

// Origin: 2026-12-04, STG series=day ran out of time on the letters reads (a
// subquery per ask over an unindexed table); replies are paired in Go: the
// earliest letter from the ask's recipient back to its sender after it.
func TestPairReplies(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	ls := []letterRow{
		{From: "a", To: "b", Kind: "ask", At: t0},
		{From: "b", To: "a", Kind: "note", At: t0.Add(-time.Minute)},
		{From: "b", To: "a", Kind: "answer", At: t0.Add(2 * time.Minute)},
		{From: "b", To: "a", Kind: "note", At: t0.Add(time.Minute)},
		{From: "a", To: "c", Kind: "ask", At: t0},
		{From: "a", To: "b", Kind: "note", At: t0.Add(time.Hour)},
	}
	pairReplies(ls)
	if ls[0].Replied == nil || !ls[0].Replied.Equal(t0.Add(time.Minute)) {
		t.Fatalf("ask to b: %+v", ls[0])
	}
	if ls[4].Replied != nil || ls[1].Replied != nil || ls[5].Replied != nil {
		t.Fatalf("no reply or not an ask: %+v", ls)
	}
}
