package ledger

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
	"time"
)

// 事故 2026-12-05: whole writes to 10-cockpit/S1 and S2 (G1's standards)
// carried G2's, and a whole write to 5-approvals/D1 carried a new decision;
// each replaced the entry silently. A whole write that changes the title or
// the parent of an existing id is refused and names the next free id.
// Positive controls: a whole write keeping title and parent, merge, and a
// new id still go through.
func TestWholeWriteRefusesToReplaceAnotherEntry(t *testing.T) {
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "a", Parent: "l/G1"}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "b", Parent: "l/G1"}},
	}
	_, err := putEntry(json.RawMessage(`{"id":"l/S1","line":"l","kind":"standard","title":"other","parent":"l/G2"}`), latest)
	if err == nil || !strings.Contains(err.Error(), "l/S3") || !strings.Contains(err.Error(), "merge true") {
		t.Fatalf("err = %v", err)
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/S1","line":"l","kind":"standard","title":"a","parent":"l/G2"}`), latest); err == nil {
		t.Fatal("a parent change went through")
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/S1","line":"l","kind":"standard","title":"a","parent":"l/G1","measure":"m"}`), latest); err != nil {
		t.Fatal(err)
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/S1","merge":true,"title":"renamed"}`), latest); err != nil {
		t.Fatal(err)
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/S3","line":"l","kind":"standard","title":"c","parent":"l/G2"}`), latest); err != nil {
		t.Fatal(err)
	}
}

// Same incident: nothing said when an item sat in a round of other goals.
// A round of several goals hints it; a goal's round refuses it (below).
// Positive control: an item under a goal of its round gets no such hint.
func TestPutReceiptHintsAnItemOutsideItsRoundsGoals(t *testing.T) {
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1"}}},
	}
	has := func(got []string, s string) bool {
		return slices.ContainsFunc(got, func(h string) bool { return strings.Contains(h, s) })
	}
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Round: "l/R1", Measure: "m", Parent: "l/G2"}
	if got := hints(item, latest); !has(got, "not among the goals of its round l/R1") {
		t.Fatalf("hints = %q", got)
	}
	item.Parent = "l/G1"
	if got := hints(item, latest); has(got, "parent") {
		t.Fatalf("hints = %q", got)
	}
}

// Same incident, and the plan page's structure (10-cockpit, 12-05): ids
// named as parent, goals, standards or includes that hold nothing of that
// kind are refused; a round with a parent serves that goal alone and holds
// only its items; two current rounds of one goal are refused while rounds
// of two goals of a line may both run; includes name other lines' items.
// PROD held no dangling reference on 2026-12-05 (all 11 lines read), so the
// refusal strands nothing. Positive controls run beside each refusal.
func TestLedgerStructureRefusals(t *testing.T) {
	now := time.Now().Add(-time.Hour)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1"}},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2"}},
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/G1"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Started: &now}},
		"m/I1": {Entry: Entry{ID: "m/I1", Line: "m", Kind: KindItem, Title: "theirs"}},
	}
	if err := refsFit(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G9"}, latest); err == nil {
		t.Fatal("a parent that is no goal went through")
	}
	if err := refsFit(Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/S1"}, latest); err == nil {
		t.Fatal("a standard under a standard went through")
	}
	if err := refsFit(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G9", Dropped: "moot"}, latest); err != nil {
		t.Fatal("a dropped item was held to its parent:", err)
	}
	if err := refsFit(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G2"}, Standards: []string{"l/S1", "l/S9"}, Includes: []string{"m/I1", "m/I7"}}, latest); err == nil ||
		!strings.Contains(err.Error(), "l/S9") || !strings.Contains(err.Error(), "m/I7") || strings.Contains(err.Error(), "m/I1 ") {
		t.Fatalf("err = %v", err)
	}
	if err := refsFit(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G2"}, Standards: []string{"l/S1"}, Includes: []string{"m/I1"}}, latest); err != nil {
		t.Fatal(err)
	}

	if err := (Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Goals: []string{"l/G2"}}).checkRound(); err == nil {
		t.Fatal("a goal's round naming another goal went through")
	}
	if err := (Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Includes: []string{"l/I1"}}).checkRound(); err == nil {
		t.Fatal("a round including its own line's item went through")
	}
	if err := (Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Includes: []string{"m/I1"}}).checkRound(); err == nil {
		t.Fatal("includes on an item went through")
	}
	if err := (Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Goals: []string{"l/G1"}, Includes: []string{"m/I1"}}).checkRound(); err != nil {
		t.Fatal(err)
	}

	if err := roundFits(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G2", Round: "l/R1"}, latest); err == nil {
		t.Fatal("an item of G2 in G1's round went through")
	}
	if err := roundFits(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1", Round: "l/R1"}, latest); err != nil {
		t.Fatal(err)
	}
	if err := roundFits(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1", Started: &now}, latest); err == nil {
		t.Fatal("a second current round of G1 went through")
	}
	if err := roundFits(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G2", Started: &now}, latest); err != nil {
		t.Fatal("a current round of another goal was refused:", err)
	}
}

// The plan page draws goal → round → items (10-cockpit, 12-05): a page cut
// to one goal keeps the rounds that serve it alone or list it among others,
// and drops the rounds of the line's other goals.
func TestUnderGoalKeepsItsRounds(t *testing.T) {
	d := LineDetail{Rounds: []RoundView{
		{ID: "l/R1", Parent: "l/G1"}, {ID: "l/R2", Parent: "l/G2"},
		{ID: "l/R3", Goals: []string{"l/G1", "l/G2"}}, {ID: "l/R4", Goals: []string{"l/G2"}},
	}}
	got := underGoal(d, "l/G1", "l", map[string]Version{})
	var ids []string
	for _, r := range got.Rounds {
		ids = append(ids, r.ID)
	}
	if !slices.Equal(ids, []string{"l/R1", "l/R3"}) {
		t.Fatalf("rounds = %v", ids)
	}
}

// PROD 2026-12-05: the refusal for 5-approvals/I17 named I4, a number below
// those given out (I1–I18 with gaps), as if numbers were refilled. The next
// id is one past the highest of that line and letter, gaps or not; another
// line's or letter's ids do not count.
func TestNextFreeIsOnePastTheHighest(t *testing.T) {
	latest := map[string]Version{"l/I1": {}, "l/I5": {}, "l/G9": {}, "m/I7": {}, "l/I12": {}}
	if got := nextFree("l/I1", latest); got != "l/I13" {
		t.Fatalf("next = %s", got)
	}
	if got := nextFree("l/S1", latest); got != "l/S1" {
		t.Fatalf("next standard = %s", got)
	}
}
