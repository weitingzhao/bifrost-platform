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
