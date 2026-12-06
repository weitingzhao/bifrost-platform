package ledger

import (
	"testing"
	"time"
)

// 2026-12-05 10-cockpit/I24: the plan page could not answer when a round
// closes or what holds it, because the ledger had no place for the line's
// expected dates and no list of the items behind a standard.
func TestPlanDatesAndItemsBehindAStandard(t *testing.T) {
	day := func(d int) *time.Time { x := time.Date(2026, 12, d, 18, 0, 0, 0, time.UTC); return &x }
	at := func(h int) time.Time { return time.Date(2026, 12, 5, h, 0, 0, 0, time.UTC) }
	s5 := Entry{ID: "l/S5", Line: "l", Kind: KindStandard, Title: "met", ExpectedBy: day(8)}
	s6 := Entry{ID: "l/S6", Line: "l", Kind: KindStandard, Title: "put off", DeferredTo: "l/R3"}
	latest := map[string]Version{
		"l/S5": {Entry: s5},
		"l/S6": {Entry: s6},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Round: "l/R2", Standards: []string{"l/S5"}, Title: "still open"}},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Round: "l/R2", Standards: []string{"l/S5"}, Title: "done"}},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Round: "l/R1", Standards: []string{"l/S5"}, Title: "carried out of R2"}},
		"o/I9": {Entry: Entry{ID: "o/I9", Line: "o", Kind: KindItem, Standards: []string{"l/S5"}, Title: "other line"}},
		"l/I4": {Entry: Entry{ID: "l/I4", Line: "l", Kind: KindItem, Round: "l/R2", Title: "cites nothing"}},
	}
	// The date was written at 10:00 and kept through a later edit of the
	// title: it was said at 10:00, by the line.
	all := map[string][]Version{"l/S5": {
		{Entry: Entry{ID: "l/S5", Kind: KindStandard, Title: "first"}, By: "thread:a", At: at(9)},
		{Entry: Entry{ID: "l/S5", Kind: KindStandard, Title: "first", ExpectedBy: day(8)}, By: "thread:a", At: at(10)},
		{Entry: s5, By: "thread:b", At: at(11)},
	}}
	rs := []RoundView{
		{ID: "l/R2", Standards: []string{"l/S5", "l/S6"}, Items: []string{"l/I1", "l/I2", "l/I3", "l/I4"},
			Included: []IncludedItem{{ID: "o/I9", Line: "o", Status: StatePending}}},
		{ID: "l/R3", Standards: []string{"l/S6"}},
	}
	status := map[string]string{"l/I1": StatePending, "l/I2": StateOK, "l/I3": StatePending, "l/I4": StatePending}
	roundStandards(rs, latest, all, status, func(string, *ReadingRef) *ReadingView { return &ReadingView{Status: StateOK} },
		func(string) (Verdict, bool) { return Verdict{Verdict: auditReached}, true })

	s := rs[0].StandardStates[0]
	if s.Status != StateOK || s.OpenItems != 2 || len(s.Items) != 3 {
		t.Fatalf("S5 in R2: want ok with I1, I2 and o/I9 (2 open), got %+v", s)
	}
	if s.Items[0].ID != "l/I1" || !s.Items[0].Open || s.Items[1].Open || s.Items[2].Line != "o" || !s.Items[2].Open {
		t.Fatalf("items: %+v", s.Items)
	}
	if s.ExpectedBy == nil || !s.ExpectedBy.Equal(*day(8)) || s.ExpectedBySaid == nil || !s.ExpectedBySaid.At.Equal(at(10)) || s.ExpectedBySaid.By != "thread:a" {
		t.Fatalf("expected_by: %+v said %+v", s.ExpectedBy, s.ExpectedBySaid)
	}
	if d := rs[0].StandardStates[1]; d.DeferredTo != "l/R3" {
		t.Fatalf("S6 in R2 reads deferred to R3: %+v", d)
	}
	// Control: in the round it was put off to, it is not deferred.
	if d := rs[1].StandardStates[0]; d.DeferredTo != "" || len(d.Items) != 0 || d.Items == nil {
		t.Fatalf("S6 in R3: %+v", d)
	}
}

func TestPlanDatesBelongToTheirKinds(t *testing.T) {
	now := time.Now()
	for name, e := range map[string]Entry{
		"expected_close on an item": {ID: "l/I1", Line: "l", Kind: KindItem, Title: "x", ExpectedClose: &now},
		"expected_by on a round":    {ID: "l/R1", Line: "l", Kind: KindRound, Title: "x", ExpectedBy: &now},
		"deferred_to on an item":    {ID: "l/I1", Line: "l", Kind: KindItem, Title: "x", DeferredTo: "l/R2"},
		"deferred_to not a round":   {ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", DeferredTo: "l/G2"},
	} {
		if err := e.checkRound(); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	// Control: each on its own kind is accepted.
	for name, e := range map[string]Entry{
		"round":    {ID: "l/R1", Line: "l", Kind: KindRound, Title: "x", ExpectedClose: &now},
		"standard": {ID: "l/S1", Line: "l", Kind: KindStandard, Title: "x", ExpectedBy: &now, DeferredTo: "o/R2"},
	} {
		if err := e.checkRound(); err != nil {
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
