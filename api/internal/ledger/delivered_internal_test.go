package ledger

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Origin 2026-12-04: 10-cockpit's goal G2 had items I8 to I17 that five other
// lines' commits delivered under their own Work ids, so its page read eight
// of them "no commit found" and 0% done (UI chief of staff,
// m_01M91VJ8CHD95JPX7VQ6WPZRFY). An item naming the delivering items in
// delivered_by reads their states and commits. Positive control: once every
// delivering item is on PROD it reads ok; a dropped one leaves the count.
func TestAnItemReadsTheItemsThatDeliverIt(t *testing.T) {
	now := time.Now()
	latest := map[string]Version{
		"a/I1": {Entry: Entry{ID: "a/I1", Line: "a", Kind: KindItem, Title: "x", Work: []string{"W-1"}}},
		"b/I2": {Entry: Entry{ID: "b/I2", Line: "b", Kind: KindItem, Title: "y", Work: []string{"W-2"}}},
		"c/I3": {Entry: Entry{ID: "c/I3", Line: "c", Kind: KindItem, Title: "z", Dropped: "moot"}},
	}
	plan := Entry{ID: "p/I8", Line: "p", Kind: KindItem, Title: "plan", DeliveredBy: []string{"a/I1", "b/I2", "c/I3"}}
	commits := []Commit{
		{Repo: "r", SHA: "1", Work: []string{"W-1"}, Landed: true, ProdAt: now},
		{Repo: "r", SHA: "2", Work: []string{"W-2"}, Landed: true},
	}
	rt := Routes{}
	ctx := context.Background()
	follow := func() State {
		st := rt.state(ctx, plan, commits)
		rt.follow(ctx, &st, plan, latest, commits, map[string]*ReadingView{})
		return st
	}
	st := follow()
	if st.Status != StatePending || st.Progress == nil || st.Progress.Done != 1 || st.Progress.Total != 2 || !strings.Contains(st.Reason, "1 ok, 1 pending") {
		t.Fatalf("half delivered: %s %q %+v", st.Status, st.Reason, st.Progress)
	}
	commits[1].ProdAt = now
	if st := follow(); st.Status != StateOK {
		t.Fatalf("all delivered: %s %q", st.Status, st.Reason)
	}
	if by := measuredBy(plan, latest); by != MeasuredByItems {
		t.Fatalf("measured_by = %s", by)
	}
	for _, bad := range []Entry{
		{ID: "p/I8", Line: "p", Kind: KindItem, Title: "t", DeliveredBy: []string{"p/I8"}},
		{ID: "p/I8", Line: "p", Kind: KindItem, Title: "t", DeliveredBy: []string{"a/G1"}},
		{ID: "p/G1", Line: "p", Kind: KindGoal, Title: "t", DeliveredBy: []string{"a/I1"}},
	} {
		if bad.check() == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
}

// Origin as above: 10-cockpit's page mixed its goals G1 and G2. ?parent= cuts
// it to one goal. Positive control: an item under the other goal is gone.
func TestALinePageCutsToOneGoal(t *testing.T) {
	latest := map[string]Version{
		"p/G1": {Entry: Entry{ID: "p/G1", Line: "p", Kind: KindGoal, Title: "one"}},
		"p/G2": {Entry: Entry{ID: "p/G2", Line: "p", Kind: KindGoal, Title: "two"}},
		"p/I1": {Entry: Entry{ID: "p/I1", Line: "p", Kind: KindItem, Parent: "p/G1"}},
		"p/I2": {Entry: Entry{ID: "p/I2", Line: "p", Kind: KindItem, Parent: "p/G2"}},
	}
	r2 := newRollup()
	r2.ItemsOpen = 1
	d := LineDetail{Goals: []ItemView{{ID: "p/G1"}, {ID: "p/G2", Title: "two", Rollup: r2}}, Items: []ItemView{{ID: "p/I1"}, {ID: "p/I2"}}}
	got := underGoal(d, "p/G2", "p", latest)
	if len(got.Goals) != 1 || len(got.Items) != 1 || got.Items[0].ID != "p/I2" || got.Goal != "two" || got.Rollup.ItemsOpen != 1 {
		t.Fatalf("cut = %+v", got)
	}
}

// Origin 2026-12-04: 10-cockpit left the commits off four items still in
// work (I11, I12, I13, I16), because once they reached PROD the item read
// done whatever was left; without them the items read unmeasured (UI chief of
// staff, m_01M91VNV440E29RGJ6J99X14PD). more keeps such an item pending.
// Positive control: the same item without more reads ok. A Work id shaped
// like a branch, as the lineage keeps it, is accepted; unassigned is not.
func TestMoreKeepsAnItemWithLiveCommitsOpen(t *testing.T) {
	commits := []Commit{{Repo: "r", SHA: "1", Work: []string{"d5-ledger-measure"}, Landed: true, ProdAt: time.Now()}}
	e := Entry{ID: "p/I11", Line: "p", Kind: KindItem, Title: "t", Work: []string{"d5-ledger-measure"}, More: true}
	if err := e.check(); err != nil {
		t.Fatalf("check: %v", err)
	}
	if st := stateOf(e, commits, Verdict{}, false, time.Now()); st.Status != StatePending || !strings.Contains(st.Reason, "more to come") {
		t.Fatalf("more: %s %q", st.Status, st.Reason)
	}
	e.More = false
	if st := stateOf(e, commits, Verdict{}, false, time.Now()); st.Status != StateOK {
		t.Fatalf("done: %s %q", st.Status, st.Reason)
	}
	if bad := (Entry{ID: "p/I1", Line: "p", Kind: KindItem, Title: "t", Work: []string{"unassigned"}}); bad.check() == nil {
		t.Fatal("accepted unassigned")
	}
	if bad := (Entry{ID: "p/G1", Line: "p", Kind: KindGoal, Title: "t", More: true}); bad.check() == nil {
		t.Fatal("accepted more on a goal")
	}
}
