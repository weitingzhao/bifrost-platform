package ledger

import (
	"context"
	"testing"
	"time"
)

// 2026-12-05, 5-approvals/I12: the plan page's timeline needs rounds; R1 of
// 10-cockpit ended with 3 done and 7 carried to R2, and those numbers were
// counted by hand because the ledger had no round.

func tp(s string) *time.Time {
	t, _ := time.Parse(time.RFC3339, s)
	return &t
}

func TestRoundFieldsBelongToTheirKinds(t *testing.T) {
	bad := []Entry{
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Started: tp("2026-12-05T00:00:00Z")},
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Round: "m/R1"},
		{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "t", Round: "l/R1"},
		{ID: "l/R1", Line: "l", Kind: KindRound, Title: "t", Ended: tp("2026-12-05T00:00:00Z")},
		{ID: "l/R1", Line: "l", Kind: KindRound, Title: "t", Started: tp("2026-12-05T01:00:00Z"), Ended: tp("2026-12-05T00:00:00Z")},
		{ID: "l/R1", Line: "l", Kind: KindRound, Title: "t", Goals: []string{"l/S1"}},
	}
	for i, e := range bad {
		if e.check() == nil {
			t.Errorf("case %d: %+v passed", i, e)
		}
	}
	good := []Entry{
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Round: "l/R2"},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "t", Goals: []string{"l/G2"}, Started: tp("2026-12-05T09:28:00Z"), DecidedBy: "m_1"},
	}
	for i, e := range good {
		if err := e.check(); err != nil {
			t.Errorf("good %d: %v", i, err)
		}
	}
}

func TestRoundFitsOneCurrentRoundAndAKnownRound(t *testing.T) {
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Started: tp("2026-12-04T23:26:00Z")}},
	}
	r2 := Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r2", Started: tp("2026-12-05T09:28:00Z")}
	if roundFits(r2, latest) == nil {
		t.Fatal("a second current round passed")
	}
	if roundFits(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Round: "l/R3"}, latest) == nil {
		t.Fatal("an item naming a round that is not written passed")
	}
	latest["l/R1"] = Version{Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Started: tp("2026-12-04T23:26:00Z"), Ended: tp("2026-12-05T09:28:00Z")}}
	if err := roundFits(r2, latest); err != nil {
		t.Fatalf("R2 after R1 ended: %v", err)
	}
}

func TestStaysReadFromVersions(t *testing.T) {
	at := func(h int) time.Time { return time.Date(2026, 12, 5, h, 0, 0, 0, time.UTC) }
	vs := []Version{
		{Entry: Entry{Round: ""}, At: at(1)},
		{Entry: Entry{Round: "l/R1"}, At: at(2)},
		{Entry: Entry{Round: "l/R2"}, At: at(9)},
	}
	ends := map[string]*time.Time{"l/R1": tp("2026-12-05T09:00:00Z"), "l/R2": nil}
	st := stays(vs, State{Status: StatePending}, ends)
	if len(st) != 2 || st[0].Outcome != OutcomeCarried || st[0].To != "l/R2" || !st[0].JoinedAt.Equal(at(2)) || st[1].Outcome != OutcomeInRound {
		t.Fatalf("carried then in progress: %+v", st)
	}
	if st = stays(vs, State{Status: StateOK}, ends); st[1].Outcome != OutcomeDone {
		t.Fatalf("done in R2: %+v", st)
	}
	if st = stays(vs[:2], State{Status: StatePending}, ends); st[0].Outcome != OutcomeOpen {
		t.Fatalf("still in R1 after it ended: %+v", st)
	}
	// PROD 2026-12-05: right after a release the lineage was not built and
	// R1's items read pending, so the past round read "0 of 11 done".
	if st = stays(vs[:2], State{Status: StatePending, Unread: true}, ends); st[0].Outcome != OutcomeUnread {
		t.Fatalf("not read in an ended R1: %+v", st)
	}
	if st = stays(vs, State{Status: StatePending, Unread: true}, ends); st[1].Outcome != OutcomeInRound {
		t.Fatalf("not read in a round that goes on: %+v", st)
	}
	dropped := append(vs[:2:2], Version{Entry: Entry{Round: "l/R1", Dropped: "not needed"}, At: at(5), By: "thread:x"})
	if st = stays(dropped, State{Status: StatePending}, ends); len(st) != 1 || st[0].Outcome != OutcomeDropped || st[0].Why != "not needed" || st[0].By != "thread:x" {
		t.Fatalf("dropped in R1: %+v", st)
	}
}

func TestRoundsCountOutcomesAndCandidates(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Started: tp("2026-12-04T23:00:00Z"), Ended: tp("2026-12-05T09:00:00Z")}},
		"l/R2": {Entry: Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r2", Started: tp("2026-12-05T09:00:00Z")}},
		"l/R3": {Entry: Entry{ID: "l/R3", Line: "l", Kind: KindRound, Title: "r3"}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Round: "l/R1"}},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Round: "l/R2"}},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem}},
		"l/I4": {Entry: Entry{ID: "l/I4", Line: "l", Kind: KindItem}},
	}
	items := []ItemView{
		{ID: "l/I1", Kind: KindItem, Rounds: []RoundStay{{Round: "l/R1", Outcome: OutcomeDone}}, State: State{Status: StateOK}},
		{ID: "l/I2", Kind: KindItem, Rounds: []RoundStay{{Round: "l/R1", Outcome: OutcomeCarried, To: "l/R2"}, {Round: "l/R2", Outcome: OutcomeInRound}}, State: State{Status: StatePending}},
		{ID: "l/I3", Kind: KindItem, Title: "next", State: State{Status: StateUnknown}},
		{ID: "l/I4", Kind: KindItem, State: State{Status: StateOK}},
	}
	rs, cand := rounds("l", latest, items, now)
	if len(rs) != 3 || rs[0].State != RoundPast || rs[1].State != RoundCurrent || rs[2].State != RoundScheduled {
		t.Fatalf("states: %+v", rs)
	}
	if rs[0].Outcomes[OutcomeDone] != 1 || rs[0].Outcomes[OutcomeCarried] != 1 || rs[0].CarriedTo["l/R2"] != 1 || len(rs[0].Items) != 2 {
		t.Fatalf("R1: %+v", rs[0])
	}
	if rs[1].Rollup.ItemsOpen != 1 || rs[1].Rollup.ItemsTotal != 1 {
		t.Fatalf("R2 rollup: %+v", rs[1].Rollup)
	}
	if len(cand) != 1 || cand[0].ID != "l/I3" {
		t.Fatalf("candidates (open, no round; done I4 is not one): %+v", cand)
	}
	// A round that lists goals keeps candidates to the items under them
	// (2026-12-05: 10-cockpit's G1 is standing work, not the next round's).
	latest["l/G1"] = Version{Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal}}
	latest["l/G2"] = Version{Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal}}
	r2 := latest["l/R2"]
	r2.Goals = []string{"l/G2"}
	latest["l/R2"] = r2
	latest["l/I3"] = Version{Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Parent: "l/G1"}}
	latest["l/I5"] = Version{Entry: Entry{ID: "l/I5", Line: "l", Kind: KindItem, Parent: "l/G2"}}
	items = append(items, ItemView{ID: "l/I5", Kind: KindItem, State: State{Status: StatePending}})
	if _, cand = rounds("l", latest, items, now); len(cand) != 1 || cand[0].ID != "l/I5" {
		t.Fatalf("candidates under the covered goal only: %+v", cand)
	}
	if rs, cand := rounds("m", latest, nil, now); rs != nil || cand != nil {
		t.Fatal("a line with no round answers nothing")
	}
}

// Origin: 10-cockpit/I24 (2026-12-05), the plan page could not say which of
// a round's closing standards were met: rounds carried only their ids. Each
// named standard now carries its state; one with no reading and one that is
// not a standard read unknown with why (controls), never ok.
func TestRoundStandardStates(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	rt := Routes{Evidence: Evidence{Reading: func(_ context.Context, r ReadingRef) (float64, bool, error) {
		if r.Name == "met" {
			return 0, true, nil
		}
		return 3, true, nil
	}}}
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Started: &now,
			Standards: []string{"l/S1", "l/S2", "m/S1", "l/S3", "l/G9"}}},
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "met", Reading: &ReadingRef{Source: "evaluation", Name: "met", Target: 0}}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "short", Reading: &ReadingRef{Source: "evaluation", Name: "short", Target: 0}}},
		"m/S1": {Entry: Entry{ID: "m/S1", Line: "m", Kind: KindStandard, Title: "other line", Reading: &ReadingRef{Source: "evaluation", Name: "met", Target: 0}}},
		"l/S3": {Entry: Entry{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "words only"}},
	}
	d := rt.detail(context.Background(), "l", latest, nil, nil)
	if len(d.Rounds) != 1 {
		t.Fatalf("rounds: %+v", d.Rounds)
	}
	got := map[string]string{}
	for _, s := range d.Rounds[0].StandardStates {
		got[s.ID] = s.Status
	}
	want := map[string]string{"l/S1": StateOK, "l/S2": StateWarn, "m/S1": StateOK, "l/S3": StateUnknown, "l/G9": StateUnknown}
	for id, st := range want {
		if got[id] != st {
			t.Fatalf("%s: %q, want %q (%+v)", id, got[id], st, d.Rounds[0].StandardStates)
		}
	}
	if s := d.Rounds[0].StandardStates[1]; s.Value == nil || *s.Value != 3 || s.Target == nil || *s.Target != 0 {
		t.Fatalf("l/S2 value and target: %+v", s)
	}
}

// Origin: 10-cockpit/I25 (2026-12-05), the plan page showed rounds under G2
// and none under G1. A goal no round serves reads as one implicit round
// holding the items under it that name no round, with the goal's standards;
// G2, which a round serves, gets none and its loose item stays a candidate
// (the control), and an item with no goal goes in no round.
func TestRoundsImplicitForAGoalNoRoundServes(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "standing"}},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "rounds"}},
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Parent: "l/G1"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Parent: "l/G2", Goals: []string{"l/G2"}, Started: tp("2026-12-05T09:00:00Z")}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Parent: "l/G1"}},
		"l/I2": {Entry: Entry{ID: "l/I2", Line: "l", Kind: KindItem, Parent: "l/I1"}},
		"l/I3": {Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Parent: "l/G2"}},
		"l/I4": {Entry: Entry{ID: "l/I4", Line: "l", Kind: KindItem}},
		"l/I5": {Entry: Entry{ID: "l/I5", Line: "l", Kind: KindItem, Parent: "l/G1", Dropped: "not needed"}},
	}
	items := []ItemView{
		{ID: "l/I1", Kind: KindItem, State: State{Status: StateOK}},
		{ID: "l/I2", Kind: KindItem, State: State{Status: StatePending}},
		{ID: "l/I3", Kind: KindItem, State: State{Status: StatePending}},
		{ID: "l/I4", Kind: KindItem, State: State{Status: StatePending}},
		{ID: "l/I5", Kind: KindItem, State: State{Status: StatePending}},
	}
	rs, cand := rounds("l", latest, items, now)
	if len(rs) != 2 || rs[0].ID != "l/R1" || rs[0].Implicit {
		t.Fatalf("rounds: %+v", rs)
	}
	r0 := rs[1]
	if r0.ID != "l/G1/R0" || !r0.Implicit || r0.Parent != "l/G1" || r0.State != RoundCurrent || r0.Title != "standing" {
		t.Fatalf("implicit: %+v", r0)
	}
	if len(r0.Items) != 2 || r0.Items[0] != "l/I1" || r0.Items[1] != "l/I2" || r0.Outcomes[OutcomeDone] != 1 || r0.Outcomes[OutcomeInRound] != 1 {
		t.Fatalf("implicit items: %+v %v", r0.Items, r0.Outcomes)
	}
	if len(r0.Standards) != 1 || r0.Standards[0] != "l/S1" || r0.Rollup.ItemsTotal != 2 || r0.Rollup.ItemsDone != 1 {
		t.Fatalf("implicit standards and rollup: %v %+v", r0.Standards, r0.Rollup)
	}
	if len(cand) != 1 || cand[0].ID != "l/I3" {
		t.Fatalf("candidates: %+v", cand)
	}
	// A line with goals and no round at all: each goal reads as one round, no candidates.
	delete(latest, "l/R1")
	if rs, cand := rounds("l", latest, items, now); len(rs) != 2 || !rs[0].Implicit || !rs[1].Implicit || len(cand) != 0 {
		t.Fatalf("no real round: %+v %+v", rs, cand)
	}
}
