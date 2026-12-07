package ledger

import (
	"context"
	"slices"
	"testing"
	"time"
)

// Origin: 2026-12-06, 10-cockpit/I40 (task m_01M973K39WQM7RXAS14VPCGNP0): open
// items no round holds need a home, the goal's backlog. A goal's rollup
// splits its items into those in a round and the backlog, the two adding up
// to the goal's counts. Controls: a done item with no round counts in the
// backlog's totals but not its ids; an item in a round, open or done, is not
// in the backlog; a dropped item is summed nowhere.
func TestAGoalSplitsItsItemsIntoRoundsAndBacklog(t *testing.T) {
	now := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "goal"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Parent: "l/G1", Started: &now}},
	}
	item := func(id, round, work string) {
		latest[id] = Version{Entry: Entry{ID: id, Line: "l", Kind: KindItem, Title: id, Parent: "l/G1", Round: round, Work: []string{work}}, At: now}
	}
	item("l/I1", "l/R1", "W-1") // in R1, delivered
	item("l/I2", "l/R1", "W-2") // in R1, open
	item("l/I3", "", "W-3")     // backlog, open
	item("l/I4", "", "W-4")     // no round, delivered
	item("l/I5", "", "W-5")     // backlog, open
	item("l/I6", "", "W-6")     // dropped: nowhere
	d6 := latest["l/I6"]
	d6.Dropped = "not pursued"
	latest["l/I6"] = d6
	live := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: now, ProdAt: now.Add(time.Minute)}
	}
	onMain := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: now}
	}
	commits := []Commit{live("1", "W-1"), onMain("2", "W-2"), onMain("3", "W-3"), live("4", "W-4"), onMain("5", "W-5")}
	d := (Routes{}).detail(context.Background(), "l", latest, nil, commits)
	g := underGoal(d, "l/G1", "l", latest).Rollup
	if g.InRounds == nil || g.Backlog == nil {
		t.Fatalf("no split: %+v", g)
	}
	if g.InRounds.ItemsTotal != 2 || g.InRounds.ItemsDelivered != 1 {
		t.Fatalf("in rounds: %+v", *g.InRounds)
	}
	if g.Backlog.ItemsTotal != 3 || g.Backlog.ItemsDelivered != 1 || g.Backlog.Count != 2 || !slices.Equal(g.Backlog.IDs, []string{"l/I3", "l/I5"}) {
		t.Fatalf("backlog: %+v", *g.Backlog)
	}
	if g.InRounds.ItemsTotal+g.Backlog.ItemsTotal != g.ItemsTotal || g.InRounds.ItemsDelivered+g.Backlog.ItemsDelivered != g.ItemsDelivered {
		t.Fatalf("split does not add up: %+v %+v total %d delivered %d", *g.InRounds, *g.Backlog, g.ItemsTotal, g.ItemsDelivered)
	}
	// The line's own rollup stays without the split.
	if d.Rollup.InRounds != nil || d.Rollup.Backlog != nil {
		t.Fatalf("line rollup split: %+v", d.Rollup)
	}
}
