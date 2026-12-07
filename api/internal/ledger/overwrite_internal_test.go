package ledger

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 事故 2026-12-05: whole writes to 10-cockpit/S1 and S2 (G1's standards)
// carried G2's, and a whole write to 5-approvals/D1 carried a new decision;
// each replaced the entry silently. A whole write that changes the title of
// an existing id is refused and names the next free id. Since 5-approvals/I41
// (task m_01M977A6Q2, 2026-12-06) a whole write without the parent the entry
// had clears it, and a merge drops it. Positive controls: a whole write
// keeping the title, merge, and a new id still go through.
func TestWholeWriteRefusesToReplaceAnotherEntry(t *testing.T) {
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "a", Parent: "l/G1"}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "b", Parent: "l/G1"}},
	}
	_, err := putEntry(json.RawMessage(`{"id":"l/S1","line":"l","kind":"standard","title":"other"}`), latest)
	if err == nil || !strings.Contains(err.Error(), "l/S3") || !strings.Contains(err.Error(), "merge true") {
		t.Fatalf("err = %v", err)
	}
	e, err := putEntry(json.RawMessage(`{"id":"l/S1","line":"l","kind":"standard","title":"a","measure":"m"}`), latest)
	if err != nil || e.Parent != "" || e.check() != nil {
		t.Fatalf("clearing the parent: %+v %v", e, err)
	}
	e, err = putEntry(json.RawMessage(`{"id":"l/S1","merge":true,"title":"renamed"}`), latest)
	if err != nil || e.Parent != "" || e.Title != "renamed" || e.check() != nil {
		t.Fatalf("merge: %+v %v", e, err)
	}
	if _, err := putEntry(json.RawMessage(`{"id":"l/S3","line":"l","kind":"standard","title":"c"}`), latest); err != nil {
		t.Fatal(err)
	}
	// A parent sent is refused on the write.
	e, err = putEntry(json.RawMessage(`{"id":"l/S1","merge":true,"parent":"l/G1"}`), latest)
	if err != nil || e.check() == nil {
		t.Fatalf("a parent went through: %+v %v", e, err)
	}
}

// Origin: 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06): the goal layer is
// gone. A goal is written only to archive one the ledger holds; a parent is
// refused on every kind; a round names no goals and no standards; a line has
// one current round, and a round already current may still be written while
// another is (legacy data). Includes name other lines' items, and an id
// named in includes must hold an item. Positive controls beside each.
func TestLedgerStructureRefusals(t *testing.T) {
	now := time.Now().Add(-time.Hour)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1"}},
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Started: &now}},
		"l/R3": {Entry: Entry{ID: "l/R3", Line: "l", Kind: KindRound, Title: "r3", Started: &now}},
		"m/I1": {Entry: Entry{ID: "m/I1", Line: "m", Kind: KindItem, Title: "theirs"}},
	}
	for _, bad := range []Entry{
		{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "new goal"},
		{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1", Text: "edited"},
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1"},
		{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "s", Parent: "l/G1"},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Parent: "l/G1"},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1"}},
		{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Standards: []string{"l/S1"}},
	} {
		if err := bad.check(); err == nil {
			t.Fatalf("accepted %+v", bad)
		}
	}
	if err := (Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r"}).checkNoGoal(); err != nil {
		t.Fatal(err)
	}
	archive := Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1", Archived: "gone"}
	if err := archive.check(); err != nil {
		t.Fatal("archiving a goal:", err)
	}
	if err := goalFits(archive, latest); err != nil {
		t.Fatal("archiving a goal:", err)
	}
	if err := goalFits(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Archived: "gone"}, latest); err == nil || !strings.Contains(err.Error(), "5-approvals/I41") {
		t.Fatalf("a new goal went through: %v", err)
	}

	if err := refsFit(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Includes: []string{"m/I1", "m/I7"}}, latest); err == nil ||
		!strings.Contains(err.Error(), "m/I7") || strings.Contains(err.Error(), "m/I1 ") {
		t.Fatalf("err = %v", err)
	}
	if err := refsFit(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Includes: []string{"m/I1"}}, latest); err != nil {
		t.Fatal(err)
	}
	if err := (Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Includes: []string{"l/I1"}}).check(); err == nil {
		t.Fatal("a round including its own line's item went through")
	}
	if err := (Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Includes: []string{"m/I1"}}).check(); err == nil || !strings.Contains(err.Error(), "includes does not belong to an item") {
		t.Fatalf("includes on an item: %v", err)
	}

	if err := refsFit(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Round: "l/R9", Dropped: "moot"}, latest); err == nil {
		t.Fatal("an item in a round the line does not have went through")
	}
	if err := refsFit(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Round: "l/R1"}, latest); err != nil {
		t.Fatal(err)
	}
	if err := roundFits(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Started: &now}, latest); err == nil {
		t.Fatal("a second current round of the line went through")
	}
	if err := roundFits(Entry{ID: "l/R3", Line: "l", Kind: KindRound, Title: "r3 renamed", Started: &now}, latest); err != nil {
		t.Fatal("a round already current was refused:", err)
	}
	if err := roundFits(Entry{ID: "m/R1", Line: "m", Kind: KindRound, Title: "r", Started: &now}, latest); err != nil {
		t.Fatal("another line's current round was refused:", err)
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
