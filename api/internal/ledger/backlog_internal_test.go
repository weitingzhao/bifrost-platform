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
