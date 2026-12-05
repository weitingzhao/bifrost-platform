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
