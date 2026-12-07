package ledger

import (
	"slices"
	"strings"
	"testing"
)

// Origin 2026-12-04: the line-plan page groups items by work, waiting_on and
// wait, and many hand-written items lacked them (UI chief of staff,
// m_01M91S8E8YCDEXM1REDVC14M1S). The receipt says what is missing and still
// accepts the item. Positive control: a complete item, a note and a dropped
// item get no hint.
func TestPutReceiptHintsWhatAnItemLacks(t *testing.T) {
	item := func(e Entry) Entry { e.Kind = KindItem; return e }
	if got := hints(item(Entry{}), nil); len(got) != 1 || !slices.ContainsFunc(got, func(h string) bool { return strings.HasPrefix(h, "nothing measures") }) {
		t.Fatalf("bare item hints = %q", got)
	}
	if got := hints(item(Entry{Work: []string{"W-1"}, WaitingOn: "the Owner"}), nil); len(got) != 1 {
		t.Fatalf("waiting_on without wait hints = %q", got)
	}
	if got := hints(item(Entry{Work: []string{"W-1"}, WaitingOn: "x", Wait: &Wait{What: "x"}}), nil); len(got) != 1 {
		t.Fatalf("wait without max_minutes hints = %q", got)
	}
	for _, e := range []Entry{
		item(Entry{Work: []string{"W-1"}, WaitingOn: "x", Wait: &Wait{What: "x", MaxMinutes: 60}}),
		{Kind: KindNote},
		item(Entry{Dropped: "superseded"}),
	} {
		if got := hints(e, nil); got != nil {
			t.Fatalf("%+v hints = %q, want none", e, got)
		}
	}
}

// Origin 2026-12-07: 11-station/I89 took the Work id of platform a446c1cc and
// read delivered the moment it was written (8-4-cadence,
// m_01M994CK84H1BFY4A27AM8802Y). The receipt names the Work ids commits
// already carry and how many. Positive control: an id no commit carries
// gets no hint.
func TestAReceiptSaysWhichWorkIDsCommitsAlreadyCarry(t *testing.T) {
	commits := []Commit{{SHA: "a", Work: []string{"W-1"}}, {SHA: "b", Work: []string{"W-1", "W-2"}}}
	got := takenWork([]string{"W-1", "W-3"}, commits)
	if len(got) != 1 || !strings.Contains(got[0], "W-1 (2)") || strings.Contains(got[0], "W-3") {
		t.Fatalf("takenWork = %q", got)
	}
	if got := takenWork([]string{"W-9"}, commits); got != nil {
		t.Fatalf("an id no commit carries hints %q", got)
	}
}
