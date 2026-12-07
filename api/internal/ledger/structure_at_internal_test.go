package ledger

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// TestStructureOfRowsBeforeAt: StructureAt folds the rows written before its
// instant (OfType's upper bound) and runs structure on them, so a cycle that a
// later version broke still reads at an instant before the break, and a
// version written after it does not count (12-06, the readings
// ledger_wait_cycles and ledger_waits_unowned replay a closed window's end).
func TestStructureOfRowsBeforeAt(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	row := func(e Entry, at time.Time) eventlog.Row {
		b, err := json.Marshal(e.body())
		if err != nil {
			t.Fatal(err)
		}
		var body map[string]any
		if err := json.Unmarshal(b, &body); err != nil {
			t.Fatal(err)
		}
		return eventlog.Row{Body: body, At: at}
	}
	wait := &Wait{What: "x", Since: t0, MaxMinutes: 60, EscalateTo: "coord", On: []string{"b/I1"}}
	rows := []eventlog.Row{
		row(Entry{ID: "a/I1", Line: "a", Kind: KindItem, Title: "t", Wait: wait}, t0),
		row(Entry{ID: "b/I1", Line: "b", Kind: KindItem, Title: "t", DeliveredBy: []string{"a/I1"}}, t0),
		row(Entry{ID: "c/I1", Line: "c", Kind: KindItem, Title: "t", WaitingOn: "someone"}, t0),
		// later: a/I1 is dropped, c/I1 gets a dated wait
		row(Entry{ID: "a/I1", Line: "a", Kind: KindItem, Title: "t", Wait: wait, Dropped: "moot"}, t0.Add(2*time.Hour)),
		row(Entry{ID: "c/I1", Line: "c", Kind: KindItem, Title: "t", WaitingOn: "someone", Wait: wait}, t0.Add(2*time.Hour)),
	}
	before := func(at time.Time) Structure {
		var in []eventlog.Row
		for _, r := range rows {
			if r.At.Before(at) {
				in = append(in, r)
			}
		}
		latest, all := fold(in)
		return structure(latest, all, time.Now())
	}
	s := before(t0.Add(time.Hour))
	if len(s.WaitCycles) != 1 || !slices.Equal(s.WaitCycles[0], []string{"a/I1", "b/I1"}) || !slices.Equal(s.WaitsUnowned.IDs, []string{"c/I1"}) {
		t.Fatalf("before the break: cycles %v, unowned %v", s.WaitCycles, s.WaitsUnowned.IDs)
	}
	s = before(t0.Add(3 * time.Hour))
	if len(s.WaitCycles) != 0 || s.WaitsUnowned.Count != 0 {
		t.Fatalf("after: cycles %v, unowned %v", s.WaitCycles, s.WaitsUnowned.IDs)
	}
}
