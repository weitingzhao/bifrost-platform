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

// Origin: 12-audit/I23, archived 12-07 with its wait still on it, read as a
// wait past its limit on 12-08 (the Stop hook and the station's letter
// m_01M9BA5QJPJDC5BN3R4G8PTNMH): an archived item is put away, so its last
// wait warns no one and joins no wait graph. Control: the same wait on an
// open item still warns.
func TestArchivedItemsWaitRingsForNoOne(t *testing.T) {
	at := time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC)
	wait := &Wait{What: "x", Since: at.Add(-3 * time.Hour), MaxMinutes: 60, EscalateTo: "coord", On: []string{"b/I1"}}
	open := Entry{ID: "a/I1", Line: "a", Kind: KindItem, Title: "t", Wait: wait}
	if st := stateOf(open, nil, Verdict{}, false, at); st.Status != StateWarn {
		t.Fatalf("open item past its wait: %+v", st)
	}
	put := open
	put.Archived = "done elsewhere"
	if st := stateOf(put, nil, Verdict{}, false, at); st.Status == StateWarn || st.Until != nil {
		t.Fatalf("archived item read its wait: %+v", st)
	}
	back := Entry{ID: "b/I1", Line: "b", Kind: KindItem, Title: "t", Wait: &Wait{What: "x", Since: at, MaxMinutes: 60, EscalateTo: "coord", On: []string{"a/I1"}}}
	unowned := Entry{ID: "c/I1", Line: "c", Kind: KindItem, Title: "t", WaitingOn: "someone", Archived: "moot"}
	latest := map[string]Version{"a/I1": {Entry: put}, "b/I1": {Entry: back}, "c/I1": {Entry: unowned}}
	if s := structure(latest, nil, at); len(s.WaitCycles) != 0 || len(s.SeatWaitPairs) != 0 || s.WaitsUnowned.Count != 0 {
		t.Fatalf("archived items in the wait structure: %+v", s)
	}
	latest["a/I1"] = Version{Entry: open}
	if s := structure(latest, nil, at); len(s.WaitCycles) != 1 {
		t.Fatalf("control: open items lost their cycle: %+v", s.WaitCycles)
	}
}
