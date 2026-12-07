package ledger

import (
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The goal layer is gone (5-approvals/I41): a round is its line's, an item
// is in a round, in the line's Backlog or dropped, and a standard is a row of
// the line's scorecard. Stored versions keep their goals, parents and a
// round's goals and standards; a new write refuses them, and every read
// ignores them.

// goalGone is what a refused goal write says.
const goalGone = "the goal layer is gone (5-approvals/I41): write the line's intent as a standard (S) or a note (N)"

// checkNoGoal refuses a goal write that does not archive (goalFits checks
// the goal is one the ledger holds). Parents, a round's goals and standards
// are refused by the field table (fields.go).
func (e Entry) checkNoGoal() error {
	if e.Kind == KindGoal && e.Archived == "" {
		return eventlog.Invalid("%s", goalGone)
	}
	return nil
}

// goalFits lets a goal through only as a new version of a goal the ledger
// holds that archives it: what a line does with its old goals, and what
// MigrateGoals writes.
func goalFits(e Entry, latest map[string]Version) error {
	if e.Kind != KindGoal {
		return nil
	}
	if prev, ok := latest[e.ID]; !ok || prev.Kind != KindGoal || e.Archived == "" {
		return eventlog.Invalid("%s", goalGone)
	}
	return nil
}

// CurrentRound is a line's current round and how far its items are
// delivered (the round's rollup, other lines' items it includes counted).
type CurrentRound struct {
	ID             string   `json:"id"`
	Title          string   `json:"title"`
	ItemsDelivered int      `json:"items_delivered"`
	ItemsTotal     int      `json:"items_total"`
	LeftIDs        []string `json:"left_ids"`
}

// Backlog is a line's items in no round that are not delivered and not
// dropped, handed over or archived, in id order. A delivered item in no
// round, verifying or not, is in none (5-approvals/I41).
type Backlog struct {
	Count int      `json:"count"`
	IDs   []string `json:"ids"`
}

// alsoCurrent is the notice a line's page gives for each current round
// other than the one it reads as current.
func alsoCurrent(id string) string {
	return id + " is also current: end it or merge it (5-approvals/I41)"
}

// currentRound picks the line's current round among its rounds (archived
// ones left out): the one started last, the higher id on a tie. A line has
// one; legacy data may hold more (two goals' rounds), and each other one is
// named in a notice and stays in rounds.
func currentRound(rs []RoundView) (*CurrentRound, []string) {
	var cur []RoundView
	for _, r := range rs {
		if r.State == RoundCurrent && r.Archived == "" {
			cur = append(cur, r)
		}
	}
	if len(cur) == 0 {
		return nil, []string{}
	}
	started := func(r RoundView) time.Time {
		if r.Started == nil {
			return time.Time{}
		}
		return *r.Started
	}
	sort.SliceStable(cur, func(i, j int) bool {
		a, b := started(cur[i]), started(cur[j])
		if !a.Equal(b) {
			return a.After(b)
		}
		return idLess(cur[j].ID, cur[i].ID)
	})
	r := cur[0]
	out := &CurrentRound{ID: r.ID, Title: r.Title, LeftIDs: []string{}}
	if r.Rollup != nil {
		out.ItemsDelivered, out.ItemsTotal = r.Rollup.ItemsDelivered, r.Rollup.ItemsTotal
		out.LeftIDs = append(out.LeftIDs, r.Rollup.LeftIDs...)
	}
	notices := []string{}
	for _, o := range cur[1:] {
		notices = append(notices, alsoCurrent(o.ID))
	}
	sort.Strings(notices)
	return out, notices
}

// backlogOf is the line's Backlog from the item views of its page (its own
// items, every state).
func backlogOf(items []ItemView, latest map[string]Version) Backlog {
	b := Backlog{IDs: []string{}}
	for _, iv := range items {
		v, ok := latest[iv.ID]
		if !ok || iv.Kind != KindItem || iv.Line != "" || v.Round != "" || v.Dropped != "" || v.HandedTo != nil || v.Archived != "" {
			continue
		}
		if iv.Delivery != nil && iv.Delivery.Delivered {
			continue
		}
		b.IDs = append(b.IDs, iv.ID)
	}
	sort.Slice(b.IDs, func(i, j int) bool { return idLess(b.IDs[i], b.IDs[j]) })
	b.Count = len(b.IDs)
	return b
}
