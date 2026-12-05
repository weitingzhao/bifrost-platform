package ledger

import (
	"slices"
	"testing"
)

// Origin: 10-cockpit standard 7 (2026-12-04): a Codex visit asked to write a
// line's ledger was refused 403, since only the seat its own row names was
// writable. A temporary row with works_for and no end now writes that line too.
func TestWritableLinesLetsATemporaryVisitWriteTheLineItWorksFor(t *testing.T) {
	seats := []RosterSeat{
		{Seat: "5-approvals", Thread: "thread:local_a", Kind: "owner"},
		{Seat: "codex-visit", Thread: "thread:codex-1", Kind: "temporary", WorksFor: "10-cockpit"},
		{Seat: "codex-old", Thread: "thread:codex-2", Kind: "temporary", WorksFor: "10-cockpit", Ended: "2026-12-01"},
		{Seat: "odd", Thread: "thread:local_b", Kind: "owner", WorksFor: "10-cockpit"},
	}
	cases := map[string][]string{
		"thread:local_a": {"5-approvals"},
		"thread:codex-1": {"codex-visit", "10-cockpit"},
		"thread:codex-2": nil,     // ended: nothing, its own row neither
		"thread:local_b": {"odd"}, // works_for counts on a temporary row only
		"thread:nobody":  nil,
	}
	for actor, want := range cases {
		if got := WritableLines(seats, actor); !slices.Equal(got, want) {
			t.Errorf("%s: %v, want %v", actor, got, want)
		}
	}
}

// Origin: 2026-12-05, the work desk answered that the Codex it starts has a
// new thread each run and no roster row, so standard 7's works_for rule never
// reaches it (5-approvals/I11). An executor of an open task writes the
// sender's line; with no open task (positive control) it writes nothing.
func TestTaskWritableLinesLetsAnExecutorWriteTheSendersLine(t *testing.T) {
	seats := []RosterSeat{
		{Seat: "5-approvals", Thread: "thread:local_a", Kind: "owner"},
		{Seat: "ui-chief", Thread: "thread:local_c", Kind: "temporary", WorksFor: "10-cockpit"},
		{Seat: "gone", Thread: "thread:local_d", Kind: "owner", Ended: "2026-12-01"},
	}
	cases := []struct {
		actor   string
		senders []string
		want    []string
	}{
		{"thread:codex-run", nil, nil},
		{"thread:codex-run", []string{"thread:local_a"}, []string{"5-approvals"}},
		// A visiting sender lends its own row, not the line it works for.
		{"thread:codex-run", []string{"thread:local_c"}, []string{"ui-chief"}},
		{"thread:codex-run", []string{"thread:local_d", "thread:stranger"}, nil},
		// The executor's own seats stay, once each.
		{"thread:local_a", []string{"thread:local_a", "thread:local_c"}, []string{"5-approvals", "ui-chief"}},
	}
	for _, c := range cases {
		if got := TaskWritableLines(seats, c.actor, c.senders); !slices.Equal(got, c.want) {
			t.Errorf("%s senders %v: %v, want %v", c.actor, c.senders, got, c.want)
		}
	}
}
