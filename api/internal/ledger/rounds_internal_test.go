package ledger

import (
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
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "t", Started: tp("2026-12-05T09:28:00Z"), DecidedBy: "m_1"},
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
	if refsFit(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", Round: "l/R3"}, latest) == nil {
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
	// Goals stored on old versions change nothing (5-approvals/I41): every
	// open item in no round is a candidate, whatever goal it named.
	latest["l/G1"] = Version{Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal}}
	latest["l/G2"] = Version{Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal}}
	r2 := latest["l/R2"]
	r2.Goals, r2.Parent = []string{"l/G2"}, "l/G2"
	latest["l/R2"] = r2
	latest["l/I3"] = Version{Entry: Entry{ID: "l/I3", Line: "l", Kind: KindItem, Parent: "l/G1"}}
	latest["l/I5"] = Version{Entry: Entry{ID: "l/I5", Line: "l", Kind: KindItem, Parent: "l/G2"}}
	items = append(items, ItemView{ID: "l/I5", Kind: KindItem, State: State{Status: StatePending}})
	if rs, cand = rounds("l", latest, items, now); len(rs) != 3 || len(cand) != 2 || cand[0].ID != "l/I3" || cand[1].ID != "l/I5" {
		t.Fatalf("candidates ignore goals: %+v %+v", rs, cand)
	}
	if rs, cand := rounds("m", latest, nil, now); rs != nil || cand != nil {
		t.Fatal("a line with no round answers nothing")
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06): a goal no round
// served read as an implicit round <goal>/R0 (10-cockpit/I25); the goal layer
// is gone and so is it. A line with goals and no written round has no round;
// its items in no round are its Backlog. Control: a written round still reads.
func TestNoImplicitRoundForAGoal(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "standing"}},
		"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Parent: "l/G1"}},
	}
	items := []ItemView{{ID: "l/I1", Kind: KindItem, State: State{Status: StatePending}}}
	if rs, cand := rounds("l", latest, items, now); rs != nil || cand != nil {
		t.Fatalf("rounds for a goal: %+v %+v", rs, cand)
	}
	latest["l/R1"] = Version{Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Started: tp("2026-12-05T09:00:00Z")}}
	if rs, cand := rounds("l", latest, items, now); len(rs) != 1 || rs[0].ID != "l/R1" || len(cand) != 1 {
		t.Fatalf("written round: %+v %+v", rs, cand)
	}
	// Its stored parent and goals are still read, deprecated (5-approvals/I44).
	r := latest["l/R1"]
	r.Goals = []string{"l/G1"}
	latest["l/R1"] = r
	if rs, _ := rounds("l", latest, items, now); rs[0].Parent != "l/G1" || len(rs[0].Goals) != 1 || rs[0].Goals[0] != "l/G1" {
		t.Fatalf("stored parent and goals: %+v", rs[0])
	}
}
