package ledger

import (
	"context"
	"fmt"
	"testing"
	"time"
)

// Origin: 2026-12-03, the Ops ledger page could not show how far an item or
// goal had got: the count of live commits was only text in status_reason
// (handover m_01M8ZQNVQ4CDX3FA6ZK120BQVW). An item with 15 of its 17
// commits on PROD reads progress {15, 17}; its goal's rollup and the line's
// count it open with those commits, a done item under a sub-item counts done
// for the goal, and an unmeasured item counts apart, not open. Percent
// (12-04, same issue: the page needed one overall figure) is done over
// done plus open, null with nothing measured; lines sum into the total.
func TestItemProgressAndGoalRollup(t *testing.T) {
	at := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	line := "0-foundation-decouple"
	e := func(id, kind, parent string, work ...string) Version {
		return Version{Entry: Entry{ID: line + "/" + id, Line: line, Kind: kind, Title: id, Parent: parent, Work: work}, At: at}
	}
	latest := map[string]Version{}
	for _, v := range []Version{
		e("G1", KindGoal, ""),
		e("I1", KindItem, line+"/G1", "w-big"),
		e("I2", KindItem, line+"/I1", "w-done"),
		e("I3", KindItem, line+"/G1"),
		e("I4", KindItem, "", "w-done"),
	} {
		latest[v.ID] = v
	}
	var commits []Commit
	for i := range 17 {
		c := Commit{Repo: "bifrost-platform", SHA: fmt.Sprintf("%040d", i), At: at, Work: []string{"w-big"}, Landed: true}
		if i < 15 {
			c.ProdAt = at
		}
		commits = append(commits, c)
	}
	commits = append(commits, Commit{Repo: "bifrost-platform", SHA: "f", At: at, Work: []string{"w-done"}, Landed: true, ProdAt: at})

	d := Routes{}.detail(context.Background(), line, latest, map[string][]Version{}, commits)

	var big *ItemView
	for i := range d.Items {
		if d.Items[i].ID == line+"/I1" {
			big = &d.Items[i]
		}
	}
	if big == nil || big.Progress == nil || *big.Progress != (Progress{Done: 15, Total: 17, Unit: UnitCommitsOnProd}) {
		t.Fatalf("I1 progress = %+v, want 15 of 17", big)
	}
	if len(d.Goals) != 1 || d.Goals[0].Rollup == nil {
		t.Fatalf("goals = %+v, want G1 with a rollup", d.Goals)
	}
	g := *d.Goals[0].Rollup
	if g.ItemsDone != 1 || g.ItemsOpen != 1 || g.ItemsUnknown != 1 || g.CommitsDone != 16 || g.CommitsTotal != 18 || g.ByState[StatePending] != 1 {
		t.Fatalf("G1 rollup = %+v, want done 1 (I2) open 1 (I1) unknown 1 (I3), 16 of 18 commits", g)
	}
	if r := d.Rollup; r.ItemsDone != 2 || r.ItemsOpen != 1 || r.ItemsUnknown != 1 || r.CommitsTotal != 19 {
		t.Fatalf("line rollup = %+v, want I4 added: done 2, 19 commits", r)
	}
	if g.PercentDone == nil || *g.PercentDone != 50 || d.Rollup.PercentDone == nil || *d.Rollup.PercentDone != 66.7 || d.Rollup.Rule != RollupRule {
		t.Fatalf("percent goal %v line %v (%q), want 50 and 66.7: done over done plus open, unmeasured left out", g.PercentDone, d.Rollup.PercentDone, d.Rollup.Rule)
	}
	sum := newRollup()
	sum.merge(d.Rollup)
	sum.merge(Rollup{ItemsOpen: 1, ByState: map[string]int{StatePending: 1}})
	sum.finish()
	if sum.PercentDone == nil || *sum.PercentDone != 50 || sum.ByState[StatePending] != 2 {
		t.Fatalf("summed rollup = %+v, want 2 of 4 measured = 50%%", sum)
	}
	empty := newRollup()
	empty.finish()
	if empty.PercentDone != nil {
		t.Fatalf("empty rollup percent = %v, want null", *empty.PercentDone)
	}
	for _, it := range d.Items {
		if it.ID == line+"/I3" && it.Progress != nil {
			t.Fatalf("unmeasured I3 has progress %+v, want null", it.Progress)
		}
	}
}

// Origin 2026-12-04: 10-cockpit's G2 read 50% done (3 of 6) with 11 items in
// scope, 5 of them keyed and not started; items-v1 left them out as
// unmeasured (UI chief of staff, m_01M91XRSHEQJZX8A3X25Y5PZWF). items-v2
// counts an unknown item that names what measures it as not started, 0
// done. Positive control: an item nothing measures stays out.
func TestNotStartedItemsCountInThePercent(t *testing.T) {
	r := newRollup()
	r.add(ItemView{State: State{Status: StateOK}, MeasuredBy: MeasuredByCommits})
	r.add(ItemView{State: State{Status: StateUnknown}, MeasuredBy: MeasuredByCommits})
	r.add(ItemView{State: State{Status: StateUnknown}, MeasuredBy: MeasuredByItems})
	r.add(ItemView{State: State{Status: StateUnknown}, MeasuredBy: MeasuredByNone})
	r.add(ItemView{State: State{Status: StateUnknown}, MeasuredBy: MeasuredBySelf})
	r.finish()
	if r.ItemsNotStarted != 2 || r.ItemsTotal != 5 || r.PercentDone == nil || *r.PercentDone != 33.3 {
		t.Fatalf("not started %d total %d percent %v, want 2, 5 and 33.3", r.ItemsNotStarted, r.ItemsTotal, r.PercentDone)
	}
}
