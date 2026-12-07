package ledger

import (
	"testing"
	"time"
)

// Origin: task m_01M96GSQ33KDC490ENYTWQ40RG (2026-12-06, 10-cockpit/I34): the
// repayment page needs every line's observed items in one read, each with its
// line, due date and value against target. Since 5-approvals/I31 the set is
// the items whose verification is verifying or overdue, done ones included;
// an item open with nothing to verify, and an item done and met, are its
// controls: they are not observed.
func TestObservingListsEveryLinesShippedItemsWaitingOnAReading(t *testing.T) {
	due1 := time.Date(2026, 12, 7, 6, 30, 0, 0, time.UTC)
	due2 := time.Date(2026, 12, 8, 6, 30, 0, 0, time.UTC)
	v, tgt := 2.0, 0.0
	latest := map[string]Version{
		"a/I1": {Entry: Entry{Line: "a", Round: "a/R1"}}, "a/I2": {Entry: Entry{Line: "a"}},
		"b/I3": {Entry: Entry{Line: "b"}}, "b/I4": {Entry: Entry{Line: "b"}},
	}
	item := func(id, verify string, due *time.Time, ev ...EvidenceRef) ItemView {
		return ItemView{ID: id, Kind: KindItem, Title: id, State: State{Verification: &Verification{State: verify, VerifyDue: due}, Evidence: ev}}
	}
	details := []LineDetail{
		{Standards: []StandardView{{ID: "a/S1", Reading: &ReadingView{ReadingRef: ReadingRef{Target: tgt, Unit: "cards"}, Value: &v, Status: StateWarn}}},
			Items: []ItemView{item("a/I1", VerifyVerifying, &due2, EvidenceRef{Kind: "reading", Ref: "a/S1", Note: "warn: 2 over the target 0"}),
				item("a/I2", VerifyNone, nil)}},
		{Items: []ItemView{item("b/I3", VerifyOverdue, &due1, EvidenceRef{Kind: "audit", Ref: "c/S9", Note: "warn: the audit concluded 部分"},
			EvidenceRef{Kind: "commit", Ref: "x@abc"},
			// PROD 2026-12-06: the audit's conclusion on the item itself is evidence too, named by artifact; not a standard.
			EvidenceRef{Kind: "audit", Ref: "sha256:80b4", Note: "达到"})},
			Done: DoneView{every: []ItemView{item("b/I4", VerifyMet, nil)}}},
	}
	got := observingOf(details, latest)
	if len(got) != 2 || got[0].ID != "b/I3" || got[1].ID != "a/I1" {
		t.Fatalf("order or set: %+v", got)
	}
	o := got[1]
	if o.Line != "a" || o.Round != "a/R1" || o.Stage != VerifyVerifying || got[0].Stage != VerifyOverdue || len(o.Standards) != 1 {
		t.Fatalf("a/I1: %+v", o)
	}
	s := o.Standards[0]
	if s.ID != "a/S1" || s.Status != StateWarn || s.By != "reading" || *s.Value != 2 || *s.Target != 0 || s.Unit != "cards" {
		t.Fatalf("a/S1: %+v", s)
	}
	a := got[0].Standards
	if got[0].Line != "b" || len(a) != 1 || a[0].By != "audit" || a[0].Value != nil || a[0].Reason != "the audit concluded 部分" {
		t.Fatalf("b/I3: %+v", got[0])
	}
}
