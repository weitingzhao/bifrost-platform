package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-03, I11 (#850, LAW-17 four): how long cards wait for the
// Owner, by the law of the wall their action stands for. One window holds
// twelve cards of apply_manifest (blocks_as maps it to a wall with LAW-6),
// waits 1..12 minutes; one card of an action no label names; one the Owner
// did not decide (a rule ran it); one decided before the window.
func TestLawWaitReadings(t *testing.T) {
	day := Window{From: time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 4, 6, 0, 0, 0, time.UTC)}
	at := day.From.Add(2 * time.Hour)
	card := func(n int, action, by string, decided time.Time, wait time.Duration) eventlog.Row {
		return eventlog.Row{Body: map[string]any{"approval": float64(n), "action": action, "decided_by": by,
			"created_at": decided.Add(-wait).Format(time.RFC3339), "decided_at": decided.Format(time.RFC3339)}}
	}
	var facts []eventlog.Row
	for i := 1; i <= 12; i++ {
		facts = append(facts, card(i, "apply_manifest", "owner", at, time.Duration(i)*time.Minute))
	}
	facts = append(facts,
		card(20, "owner_run_command", "owner", at, 30*time.Minute),
		card(21, "apply_manifest", "rule", at, 99*time.Minute),
		card(22, "apply_manifest", "owner", day.From.Add(-time.Hour), 99*time.Minute))
	src := ledgerSource{
		latestByKey: func(typ, key string, _ time.Time) ([]eventlog.Row, error) {
			if typ != "approval_seen" || key != "approval" {
				t.Fatalf("read %s by %s", typ, key)
			}
			return facts, nil
		},
		mapStatus: func() ([]byte, error) {
			return []byte(`{"walls":{"list":[{"id":"cards.apply","law":"LAW-6 三"}],"blocks_as":{"action:apply_manifest":"cards.apply"}}}`), nil
		},
	}
	rs, err := src.lawWaitReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Name+"|"+r.Labels["law"]] = r
	}
	if r := got["law_wait_minutes|LAW-6"]; r.Value == nil || *r.Value != 6.5 || r.Samples != 12 {
		t.Fatalf("p50 %+v", r)
	}
	if r := got["law_wait_minutes_total|LAW-6"]; r.Value == nil || *r.Value != 78 {
		t.Fatalf("total %+v", r)
	}
	if r := got["law_wait_minutes|"+lawUnknown]; r.Status != StatusTooFew {
		t.Fatalf("one card is too few for a median: %+v", r)
	}
	if r := got["law_wait_minutes_total|"+lawUnknown]; r.Value == nil || *r.Value != 30 || !strings.HasPrefix(r.Note, "12 of 13 cards") {
		t.Fatalf("unknown total %+v", r)
	}

	// Before decided_by was recorded, and over 92 days: unmeasured.
	for _, w := range []Window{{From: decidedBySince.Add(-time.Hour), To: decidedBySince.Add(23 * time.Hour)}, {From: day.To.Add(-93 * 24 * time.Hour), To: day.To}} {
		rs, _ := src.lawWaitReadings(w)
		for _, r := range rs {
			if r.Status != StatusUnmeasured {
				t.Fatalf("%v: %+v", w, r)
			}
		}
	}
	// No card decided: the total is a zero, the median unmeasured.
	facts = nil
	rs, _ = src.lawWaitReadings(day)
	if len(rs) != 2 || rs[0].Status != StatusUnmeasured || rs[1].Value == nil || *rs[1].Value != 0 {
		t.Fatalf("no card %+v", rs)
	}
}
