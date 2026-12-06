package ledger

import (
	"context"
	"reflect"
	"slices"
	"testing"
	"time"
)

// Origin: 2026-12-06, task m_01M966KBDBQS6PRDH5QX56KYSC: a line's page kept
// done goals, past rounds and their items beside the open work. A goal reads
// closed when its rounds are all past and nothing under it is open; fold
// leaves out closed and archived entries and past rounds, counting them, and
// changes no count or percent.
func TestFoldLeavesOutClosedArchivedAndPast(t *testing.T) {
	now := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	start, end := now.Add(-72*time.Hour), now.Add(-24*time.Hour)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "done goal"}},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "open goal"}},
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s1", Parent: "l/G1"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Parent: "l/G1", Started: &start, Ended: &end}},
		"l/R2": {Entry: Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r2", Parent: "l/G2", Started: &end}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i1", Parent: "l/G1", Round: "l/R1", Work: []string{"W-1"}}, At: start},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Title: "i2", Parent: "l/G2", Round: "l/R2", Work: []string{"W-2"}}, At: end},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Title: "i3", Parent: "l/G2", Round: "l/R2", Work: []string{"W-3"}, Archived: "kept apart"}, At: end},
	}
	commits := []Commit{
		{Repo: "bifrost-platform", SHA: "1111111111111111111111111111111111111111", Work: []string{"W-1"}, Landed: true, At: start, ProdAt: start.Add(time.Hour)},
		{Repo: "bifrost-platform", SHA: "2222222222222222222222222222222222222222", Work: []string{"W-2"}, Landed: true, At: end},
		{Repo: "bifrost-platform", SHA: "3333333333333333333333333333333333333333", Work: []string{"W-3"}, Landed: true, At: end, ProdAt: end.Add(time.Hour)},
	}
	rt := Routes{Evidence: Evidence{Now: func() time.Time { return now }}}
	d := rt.detail(context.Background(), "l", latest, nil, commits)
	closed := map[string]bool{}
	for _, g := range d.Goals {
		closed[g.ID] = g.Closed
	}
	if !closed["l/G1"] || closed["l/G2"] {
		t.Fatalf("closed %v: want G1 only", closed)
	}
	whole := d.Rollup
	f := folded(d, "l", latest)
	if f.Archived == nil || !reflect.DeepEqual(f.Archived.Goals.IDs, []string{"l/G1"}) || !reflect.DeepEqual(f.Archived.Rounds.IDs, []string{"l/R1"}) ||
		!reflect.DeepEqual(f.Archived.Standards.IDs, []string{"l/S1"}) {
		t.Fatalf("archived %+v", f.Archived)
	}
	items := append([]string{}, f.Archived.Items.IDs...)
	slices.Sort(items)
	if !reflect.DeepEqual(items, []string{"l/I1", "l/I3"}) || f.Archived.Items.Count != 2 {
		t.Fatalf("archived items %v", items)
	}
	if len(f.Goals) != 1 || f.Goals[0].ID != "l/G2" || len(f.Rounds) != 1 || f.Rounds[0].ID != "l/R2" || len(f.Items) != 1 || f.Items[0].ID != "l/I2" {
		t.Fatalf("kept goals %v rounds %v items %v", f.Goals, f.Rounds, f.Items)
	}
	if !reflect.DeepEqual(f.Rollup, whole) || f.Done.Count != d.Done.Count {
		t.Fatalf("rollup changed: %+v vs %+v", f.Rollup, whole)
	}
	// Control: an open item under G1 keeps it open, and the whole page has no archived.
	latest["l/I4"] = Version{Entry: Entry{ID: "l/I4", Line: "l", Kind: KindItem, Title: "i4", Parent: "l/G1", Work: []string{"W-2"}}, At: end}
	d2 := rt.detail(context.Background(), "l", latest, nil, commits)
	for _, g := range d2.Goals {
		if g.Closed {
			t.Fatalf("%s closed with an open item under it", g.ID)
		}
	}
	if d2.Archived != nil {
		t.Fatalf("whole page has archived %+v", d2.Archived)
	}
}

// archived names who put an entry away and when, and only goals, rounds and
// items take it.
func TestArchivedSaysWhoAndBelongsToThreeKinds(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC)
	vs := []Version{
		{Entry: Entry{ID: "l/I1"}, By: "a", At: t0},
		{Entry: Entry{ID: "l/I1", Archived: "done"}, By: "b", At: t0.Add(time.Hour)},
		{Entry: Entry{ID: "l/I1", Archived: "done", Text: "x"}, By: "c", At: t0.Add(2 * time.Hour)},
	}
	if s := saidOf(vs, archivedKey); s == nil || s.By != "b" || !s.At.Equal(t0.Add(time.Hour)) {
		t.Fatalf("said %+v", s)
	}
	for kind, ok := range map[string]bool{KindItem: true, KindRound: true, KindGoal: true, KindNote: false, KindStandard: false, KindDecided: false} {
		e := Entry{ID: "l/" + kindLetter[kind] + "1", Line: "l", Kind: kind, Title: "t", Archived: "why"}
		if err := e.check(); (err == nil) != ok {
			t.Fatalf("%s with archived: err %v", kind, err)
		}
	}
}
