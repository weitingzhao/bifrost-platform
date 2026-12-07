package ledger

import (
	"context"
	"slices"
	"testing"
	"time"
)

// Origin: 2026-12-06, 10-cockpit/I40 (task m_01M973K39WQM7RXAS14VPCGNP0): open
// items no round holds need a home, the backlog. Rewritten for 5-approvals/I41
// (task m_01M977A6Q2, 2026-12-06): the Backlog is the line's, its items in no
// round not delivered. Controls: a delivered item in no round is not in it;
// an item in a round, open or done, is not; dropped and archived ones are not.
func TestTheLineBacklogIsItsUndeliveredItemsInNoRound(t *testing.T) {
	now := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Started: &now}},
	}
	item := func(id, round, work string) {
		latest[id] = Version{Entry: Entry{ID: id, Line: "l", Kind: KindItem, Title: id, Round: round, Work: []string{work}}, At: now}
	}
	item("l/I1", "l/R1", "W-1") // in R1, delivered
	item("l/I2", "l/R1", "W-2") // in R1, open
	item("l/I3", "", "W-3")     // backlog
	item("l/I4", "", "W-4")     // no round, delivered: not in the backlog
	item("l/I5", "", "W-5")     // backlog
	item("l/I6", "", "W-6")     // dropped: nowhere
	item("l/I7", "", "W-7")     // archived: nowhere
	d6 := latest["l/I6"]
	d6.Dropped = "not pursued"
	latest["l/I6"] = d6
	d7 := latest["l/I7"]
	d7.Archived = "put away"
	latest["l/I7"] = d7
	live := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: now, ProdAt: now.Add(time.Minute)}
	}
	onMain := func(sha, work string) Commit {
		return Commit{Repo: "bifrost-platform", SHA: sha, Work: []string{work}, Landed: true, At: now}
	}
	commits := []Commit{live("1", "W-1"), onMain("2", "W-2"), onMain("3", "W-3"), live("4", "W-4"), onMain("5", "W-5"), onMain("7", "W-7")}
	d := (Routes{}).detail(context.Background(), "l", latest, nil, commits)
	if d.Backlog.Count != 2 || !slices.Equal(d.Backlog.IDs, []string{"l/I3", "l/I5"}) {
		t.Fatalf("backlog: %+v", d.Backlog)
	}
	if d.CurrentRound == nil || d.CurrentRound.ID != "l/R1" || d.CurrentRound.ItemsTotal != 2 || d.CurrentRound.ItemsDelivered != 1 || !slices.Equal(d.CurrentRound.LeftIDs, []string{"l/I2"}) {
		t.Fatalf("current round: %+v", d.CurrentRound)
	}
	// The line's rollup still sums every item, dropped ones left out.
	if d.Rollup.ItemsTotal != 6 || d.Rollup.ItemsDelivered != 2 {
		t.Fatalf("line rollup: total %d delivered %d", d.Rollup.ItemsTotal, d.Rollup.ItemsDelivered)
	}
}

// Origin: 2026-12-06, 10-cockpit/I40 (task m_01M973K39WQM7RXAS14VPCGNP0): a
// goal's rollup splits its items into those in a round and the goal's
// backlog, the two adding up to the goal's counts; kept for the Console's
// delivery page until it reads current_round, backlog and scorecard
// (5-approvals/I44). Controls: a done item with no round counts in the
// backlog's totals but not its ids; an item in a round, open or done, is not
// in the backlog; a dropped item is summed nowhere. Goals are listed whole
// with their state, archived and dropped ones too, and fold leaves those out
// (5-approvals/I45).
func TestAGoalSplitsItsItemsIntoRoundsAndBacklog(t *testing.T) {
	now := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "goal"}},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "given up", Dropped: "moot"}},
		"l/G3": {Entry: Entry{ID: "l/G3", Line: "l", Kind: KindGoal, Title: "put away", Archived: "done with"}},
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
	if len(d.Goals) != 3 || d.Goals[0].GoalState != GoalOpen || d.Goals[1].GoalState != GoalDropped || d.Goals[2].GoalState != GoalArchived || d.Goal != "goal" {
		t.Fatalf("goals: %+v", d.Goals)
	}
	g := d.Goals[0].Rollup
	if g == nil || g.InRounds == nil || g.Backlog == nil {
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
	// fold leaves the dropped and archived goals out and counts them.
	f := folded(d, latest)
	if len(f.Goals) != 1 || f.Archived == nil || !slices.Equal(f.Archived.Goals.IDs, []string{"l/G2", "l/G3"}) {
		t.Fatalf("folded goals: %+v %+v", f.Goals, f.Archived)
	}
}
