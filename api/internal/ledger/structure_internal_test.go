package ledger

import (
	"slices"
	"testing"
	"time"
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
	s := structure(latest, all)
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
