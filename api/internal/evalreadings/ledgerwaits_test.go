package evalreadings

import (
	"context"
	"errors"
	"testing"
	"time"
)

// TestLedgerWaitReadings: the waits are read at the window's end; a cycle
// and the unowned waits come out in all and by line; none is a measured 0;
// no ledger, or a failed read, is unmeasured (12-06, 10-cockpit/S13 binds
// them; the ledger's structure gained wait_cycles and waits_unowned 12-05).
func TestLedgerWaitReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	var asked time.Time
	src := ledgerSource{ledgerWaits: func(_ context.Context, at time.Time) (LedgerWaitState, error) {
		asked = at
		return LedgerWaitState{Cycles: [][]string{{"a/I1", "b/I1"}}, Unowned: []string{"a/I2", "c/I1", "a/I3"}}, nil
	}}
	rs := src.ledgerWaitReadings(day)
	if !asked.Equal(day.To) {
		t.Fatalf("read at %v, want the window's end %v", asked, day.To)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Name+"|"+r.Labels["line"]] = r
	}
	if r := by["ledger_wait_cycles|"]; r.Status != StatusOK || *r.Value != 1 || r.Note != "a/I1 -> b/I1" {
		t.Fatalf("cycles: %+v", r)
	}
	if r := by["ledger_waits_unowned|"]; r.Status != StatusOK || *r.Value != 3 {
		t.Fatalf("unowned in all: %+v", r)
	}
	if r := by["ledger_waits_unowned|a"]; r.Status != StatusOK || *r.Value != 2 {
		t.Fatalf("unowned of a: %+v", r)
	}
	if len(rs) != 4 {
		t.Fatalf("rows: %d", len(rs))
	}

	none := ledgerSource{ledgerWaits: func(context.Context, time.Time) (LedgerWaitState, error) { return LedgerWaitState{}, nil }}
	for _, r := range none.ledgerWaitReadings(day) {
		if r.Status != StatusOK || *r.Value != 0 {
			t.Fatalf("nothing waiting is a measured 0: %+v", r)
		}
	}
	failed := ledgerSource{ledgerWaits: func(context.Context, time.Time) (LedgerWaitState, error) {
		return LedgerWaitState{}, errors.New("down")
	}}
	for _, r := range append(failed.ledgerWaitReadings(day), ledgerSource{}.ledgerWaitReadings(day)...) {
		if r.Status != StatusUnmeasured || r.Value != nil {
			t.Fatalf("unread is unmeasured: %+v", r)
		}
	}
}
