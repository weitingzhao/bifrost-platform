package ledger

import (
	"testing"
	"time"
)

func TestPlanDatesBelongToTheirKinds(t *testing.T) {
	now := time.Now()
	for name, e := range map[string]Entry{
		"expected_close on an item": {ID: "l/I1", Line: "l", Kind: KindItem, Title: "x", ExpectedClose: &now},
		"expected_by on a round":    {ID: "l/R1", Line: "l", Kind: KindRound, Title: "x", ExpectedBy: &now},
		"deferred_to on an item":    {ID: "l/I1", Line: "l", Kind: KindItem, Title: "x", DeferredTo: "l/R2"},
		"deferred_to not a round":   {ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", DeferredTo: "l/G2"},
	} {
		if err := e.check(); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// Control: each on its own kind is accepted.
	for name, e := range map[string]Entry{
		"round":    {ID: "l/R1", Line: "l", Kind: KindRound, Title: "x", ExpectedClose: &now},
		"standard": {ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", ExpectedBy: &now, DeferredTo: "o/R2"},
	} {
		if err := e.check(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
	latest := map[string]Version{"l/S1": {Entry: Entry{ID: "l/S1", Kind: KindStandard}}}
	if err := refsFit(Entry{ID: "l/S1", Line: "l", Kind: KindStandard, DeferredTo: "l/R9"}, latest); err == nil {
		t.Error("deferred_to a round not written: accepted")
	}
}

func TestBodyCarriesPlanDates(t *testing.T) {
	d := time.Date(2026, 12, 8, 18, 0, 0, 0, time.UTC)
	e := Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "x", ExpectedClose: &d}
	b := e.body()
	if b["expected_close"] != "2026-12-08T18:00:00Z" {
		t.Fatalf("body: %v", b)
	}
	s := Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", ExpectedBy: &d, DeferredTo: "l/R3"}
	if !sameEntry(s, s) || sameEntry(s, Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", ExpectedBy: &d}) {
		t.Fatal("sameEntry ignores deferred_to")
	}
}

// 2026-12-05 10-cockpit/I24 (added to task m_01M94SPH): the plan page flags
// a wait that work went past, so it needs when the wait was written and the
// time of the item's newest commit on main.
func TestWaitSaidAndLastCommit(t *testing.T) {
	at := func(h int) time.Time { return time.Date(2026, 12, 5, h, 0, 0, 0, time.UTC) }
	w := &Wait{What: "x", Since: at(8), MaxMinutes: 60, EscalateTo: "roster:y"}
	vs := []Version{
		{Entry: Entry{ID: "l/I1", Kind: KindItem}, By: "thread:a", At: at(7)},
		{Entry: Entry{ID: "l/I1", Kind: KindItem, Wait: w}, By: "thread:a", At: at(8)},
		{Entry: Entry{ID: "l/I1", Kind: KindItem, Wait: w, Text: "edited"}, By: "thread:b", At: at(9)},
	}
	if s := saidOf(vs, waitKey); s == nil || !s.At.Equal(at(8)) || s.By != "thread:a" {
		t.Fatalf("wait said: %+v", s)
	}
	// Control: a changed wait was said by its newest version.
	w2 := *w
	w2.MaxMinutes = 120
	vs = append(vs, Version{Entry: Entry{ID: "l/I1", Kind: KindItem, Wait: &w2}, By: "thread:c", At: at(10)})
	if s := saidOf(vs, waitKey); s == nil || !s.At.Equal(at(10)) {
		t.Fatalf("changed wait said: %+v", s)
	}
	if saidOf(vs[:1], waitKey) != nil {
		t.Fatal("no wait, said anyway")
	}
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}, Wait: w}
	st := stateOf(e, []Commit{
		{Repo: "r", SHA: "a", At: at(11), Work: []string{"W-1"}},               // not on main: left out
		{Repo: "r", SHA: "b", At: at(10), Work: []string{"W-1"}, Landed: true}, // the newest on main
		{Repo: "r", SHA: "c", At: at(6), Work: []string{"W-1"}, Landed: true},
	}, Verdict{}, false, at(9))
	if st.LastCommitAt == nil || !st.LastCommitAt.Equal(at(10)) {
		t.Fatalf("last commit: %v", st.LastCommitAt)
	}
	if st.Until == nil || !st.Until.Equal(at(9)) {
		t.Fatalf("until: %v", st.Until)
	}
	// Control: no commit on main, no time.
	if st := stateOf(e, []Commit{{Repo: "r", SHA: "a", At: at(11), Work: []string{"W-1"}}}, Verdict{}, false, at(9)); st.LastCommitAt != nil {
		t.Fatalf("not on main: %v", st.LastCommitAt)
	}
}
