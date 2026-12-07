package ledger

import (
	"encoding/json"
	"slices"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// LAW-18 一 s10 (修法卡 #906, 2026-12-05): the overview counts each kind of
// hierarchy gap apart with its ids. Positive controls: an item under its
// round's goal, a dropped item without a goal and a goal's round count
// nowhere.
func TestStructureCountsHierarchyGaps(t *testing.T) {
	at := time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)
	v := func(e Entry) Version { return Version{Entry: e, Version: 1, At: at} }
	entries := []Entry{
		{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g"},
		{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/G1"},
		{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/S1"},
		{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1"},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1", "l/G9"}},
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "ok", Parent: "l/G1", Round: "l/R1"},
		{ID: "l/I2", Line: "l", Kind: KindItem, Title: "no goal"},
		{ID: "l/I3", Line: "l", Kind: KindItem, Title: "dropped", Dropped: "moot"},
		{ID: "l/I4", Line: "l", Kind: KindItem, Title: "other goal", Parent: "l/G2", Round: "l/R1"},
	}
	latest, all := map[string]Version{}, map[string][]Version{}
	for _, e := range entries {
		latest[e.ID] = v(e)
		all[e.ID] = []Version{v(e)}
	}
	s := structure(latest, all, time.Now())
	check := func(name string, c StructureCount, want ...string) {
		if c.Count != len(want) || !slices.Equal(c.IDs, want) {
			t.Errorf("%s = %+v, want %v", name, c, want)
		}
	}
	check("items_without_goal", s.ItemsWithoutGoal, "l/I2")
	check("items_outside_round_goal", s.ItemsOutsideRoundGoal, "l/I4")
	check("parent_not_goal", s.ParentNotGoal, "l/S2")
	check("dangling", s.Dangling, "l/I4", "l/R2")
	if len(s.RoundsNotOneGoal) != 1 || s.RoundsNotOneGoal[0].ID != "l/R2" || !s.RoundsNotOneGoal[0].CreatedAt.Equal(at) {
		t.Errorf("rounds_not_one_goal = %+v", s.RoundsNotOneGoal)
	}
}

// Origin 2026-12-05: asked whether the lines' waits went round in a cycle,
// the UI chief of staff matched four lines' open items by hand, because
// waiting_on is free text the ledger cannot join (task
// m_01M94WAH59PXABT4S4THP17KHC). wait.on names items or seats; the overview
// lists the item cycles, the pairs of lines waiting on each other and the
// waits nothing ends. Negative controls: a chain that does not close, a
// dropped item closing a cycle, and an item with a dated wait or a request
// count in none of the cycles or the unowned.
func TestStructureJoinsWaitsIntoAGraph(t *testing.T) {
	at := time.Date(2026, 12, 5, 23, 0, 0, 0, time.UTC)
	wait := func(on ...string) *Wait {
		return &Wait{What: "x", Since: at, MaxMinutes: 60, EscalateTo: "coord", On: on}
	}
	entries := []Entry{
		// a cycle across two lines, one edge by delivered_by
		{ID: "a/I1", Line: "a", Kind: KindItem, Title: "t", Wait: wait("b/I1")},
		{ID: "b/I1", Line: "b", Kind: KindItem, Title: "t", DeliveredBy: []string{"a/I1"}},
		// a chain that does not close
		{ID: "a/I2", Line: "a", Kind: KindItem, Title: "t", Wait: wait("a/I3")},
		{ID: "a/I3", Line: "a", Kind: KindItem, Title: "t", Wait: wait("c")},
		// a cycle through a dropped item does not count
		{ID: "c/I1", Line: "c", Kind: KindItem, Title: "t", Wait: wait("c/I2")},
		{ID: "c/I2", Line: "c", Kind: KindItem, Title: "t", Wait: wait("c/I1"), Dropped: "moot"},
		// seat level: c waits on a by an unrelated item (a/I3 waits on c)
		{ID: "c/I3", Line: "c", Kind: KindItem, Title: "t", Wait: wait("a")},
		// unowned: words only; owned: a request, a dated wait
		{ID: "d/I1", Line: "d", Kind: KindItem, Title: "t", WaitingOn: "someone"},
		{ID: "d/I2", Line: "d", Kind: KindItem, Title: "t", WaitingOn: "the Owner", Request: "approval:1"},
		{ID: "d/I3", Line: "d", Kind: KindItem, Title: "t", WaitingOn: "x", Wait: wait()},
		// a wait on an item that does not exist dangles
		{ID: "d/I4", Line: "d", Kind: KindItem, Title: "t", Wait: wait("e/I9")},
	}
	latest, all := map[string]Version{}, map[string][]Version{}
	for _, e := range entries {
		latest[e.ID] = Version{Entry: e, Version: 1, At: at}
		all[e.ID] = []Version{latest[e.ID]}
	}
	s := structure(latest, all, time.Now())
	if len(s.WaitCycles) != 1 || !slices.Equal(s.WaitCycles[0], []string{"a/I1", "b/I1"}) {
		t.Errorf("wait_cycles = %v, want [[a/I1 b/I1]]", s.WaitCycles)
	}
	want := []SeatWaitPair{
		{Lines: [2]string{"a", "b"}, Items: [2][]string{{"a/I1"}, {"b/I1"}}},
		{Lines: [2]string{"a", "c"}, Items: [2][]string{{"a/I3"}, {"c/I3"}}},
	}
	if len(s.SeatWaitPairs) != len(want) {
		t.Fatalf("seat_wait_pairs = %+v, want %+v", s.SeatWaitPairs, want)
	}
	for i := range want {
		g := s.SeatWaitPairs[i]
		if g.Lines != want[i].Lines || !slices.Equal(g.Items[0], want[i].Items[0]) || !slices.Equal(g.Items[1], want[i].Items[1]) {
			t.Errorf("seat_wait_pairs[%d] = %+v, want %+v", i, g, want[i])
		}
	}
	if s.WaitsUnowned.Count != 1 || s.WaitsUnowned.IDs[0] != "d/I1" {
		t.Errorf("waits_unowned = %+v, want d/I1", s.WaitsUnowned)
	}
	if !slices.Contains(s.Dangling.IDs, "d/I4") {
		t.Errorf("dangling = %v, want d/I4 in it", s.Dangling.IDs)
	}
}

// wait.on is checked when written and survives the body: an item may not
// wait on itself or on a malformed id, and an old wait without it stores
// the same body as before (no "on" key).
func TestWaitOnIsCheckedAndStored(t *testing.T) {
	at := time.Date(2026, 12, 5, 23, 0, 0, 0, time.UTC)
	base := Entry{ID: "a/I1", Line: "a", Kind: KindItem, Title: "t"}
	for _, on := range [][]string{{"a/I1"}, {"A/I2"}, {"a/S1/x"}} {
		e := base
		e.Wait = &Wait{What: "x", Since: at, MaxMinutes: 60, EscalateTo: "c", On: on}
		if err := e.check(); err == nil {
			t.Errorf("wait.on %v accepted", on)
		}
	}
	e := base
	e.Wait = &Wait{What: "x", Since: at, MaxMinutes: 60, EscalateTo: "c", On: []string{"b/I2", "8-2-comm-desk", "owner"}}
	if err := e.check(); err != nil {
		t.Fatalf("valid wait.on refused: %v", err)
	}
	raw, err := json.Marshal(e.body())
	if err != nil {
		t.Fatal(err)
	}
	var b map[string]any
	if err := json.Unmarshal(raw, &b); err != nil {
		t.Fatal(err)
	}
	if got := fromRow(eventlog.Row{Body: b}).Wait.On; !slices.Equal(got, e.Wait.On) {
		t.Errorf("wait.on read back %v, want %v", got, e.Wait.On)
	}
	e.Wait.On = nil
	if w := e.body()["wait"].(map[string]any); w["on"] != nil {
		t.Errorf("a wait without on stores %v", w)
	}
}
