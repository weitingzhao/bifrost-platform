package ledger

import (
	"encoding/json"
	"slices"
	"strings"
	"testing"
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

// Same incident: nothing said when an item named a parent that is no goal,
// or a goal outside its round, or a round named goals that did not exist.
// Positive control: an item under a goal of its round gets no such hint.
func TestPutReceiptHintsHierarchyGaps(t *testing.T) {
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1"}},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1"}}},
	}
	has := func(got []string, s string) bool {
		return slices.ContainsFunc(got, func(h string) bool { return strings.Contains(h, s) })
	}
	item := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Round: "l/R1", Measure: "m"}
	item.Parent = "l/G9"
	if got := hints(item, latest); !has(got, "l/G9 is not a goal") {
		t.Fatalf("hints = %q", got)
	}
	item.Parent = "l/G2"
	if got := hints(item, latest); !has(got, "not among the goals of its round l/R1") {
		t.Fatalf("hints = %q", got)
	}
	item.Parent = "l/G1"
	if got := hints(item, latest); has(got, "parent") {
		t.Fatalf("hints = %q", got)
	}
	round := Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r2", Goals: []string{"l/G1", "l/G7"}, Standards: []string{"l/S4"}}
	if got := hints(round, latest); len(got) != 2 || !has(got, "l/G7") || !has(got, "l/S4") {
		t.Fatalf("hints = %q", got)
	}
}
