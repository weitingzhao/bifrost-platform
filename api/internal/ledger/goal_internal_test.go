package ledger

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 5-approvals/I45 (8-4-cadence m_01M97E6G9J, m_01M97AFM0T, task m_01M97CJ6RG; 2026-12-07):
// a goal is a standalone entry of its line again. It takes title, text,
// noted_in (a round of its own line that exists), archived, dropped,
// superseded_by (another goal of its line that exists) and refs, and nothing
// else; no item, standard or round names one. A standard takes archived and
// dropped. Controls: each refused field and name beside the accepted one.
func TestAGoalIsWrittenStandalone(t *testing.T) {
	now := time.Now().Add(-time.Hour)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "g1"}},
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r", Started: &now}},
		"m/R1": {Entry: Entry{ID: "m/R1", Line: "m", Kind: KindRound, Title: "theirs", Started: &now}},
		"m/G1": {Entry: Entry{ID: "m/G1", Line: "m", Kind: KindGoal, Title: "theirs"}},
	}
	ok := func(e Entry) {
		t.Helper()
		if err := e.check(); err != nil {
			t.Fatalf("%+v: %v", e, err)
		}
		if err := refsFit(e, latest); err != nil {
			t.Fatalf("%+v: %v", e, err)
		}
	}
	refused := func(e Entry, want string) {
		t.Helper()
		err := e.check()
		if err == nil {
			err = refsFit(e, latest)
		}
		if err == nil || !strings.Contains(err.Error(), want) {
			t.Fatalf("%+v: err = %v, want %q", e, err, want)
		}
	}
	ok(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Text: "why", NotedIn: "l/R1", Refs: []string{"x"}})
	ok(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", SupersededBy: "l/G1", Archived: "replaced"})
	ok(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Dropped: "moot"})
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", NotedIn: "m/R1"}, "noted_in of a goal names a round of its own line")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", NotedIn: "l/R9"}, "l/R9 (noted_in: round)")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", SupersededBy: "l/G9"}, "l/G9 (superseded_by: goal)")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", SupersededBy: "m/G1"}, "superseded_by of a goal names a goal of its own line")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", SupersededBy: "l/G2"}, "not the goal itself")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Standards: []string{"l/S1"}}, "standards does not belong to a goal")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Work: []string{"W-1"}}, "work does not belong to a goal")
	refused(Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", Parent: "l/G1"}, "parent does not belong to a goal")
	refused(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", Parent: "l/G1"}, "parent does not belong to an item")
	refused(Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "i", NotedIn: "l/R1"}, "noted_in does not belong to an item")
	refused(Entry{ID: "l/R2", Line: "l", Kind: KindRound, Title: "r", Goals: []string{"l/G1"}}, "goals does not belong to a round")
	ok(Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Archived: "met for good"})
	ok(Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "s", Dropped: "not ours"})

	// A whole write that changes a goal's title is refused, as an item's.
	if _, err := putEntry(json.RawMessage(`{"id":"l/G1","line":"l","kind":"goal","title":"other"}`), latest); err == nil || !strings.Contains(err.Error(), "l/G2") {
		t.Fatalf("title change: %v", err)
	}
	// noted_in and superseded_by go through the stored body and back, and a
	// change of either is a new version.
	e := Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "g2", NotedIn: "l/R1", SupersededBy: "l/G1"}
	got := fromRow(eventlog.Row{Body: e.body()}).Entry
	if got.NotedIn != "l/R1" || got.SupersededBy != "l/G1" || !sameEntry(got, e) {
		t.Fatalf("round trip: %+v", got)
	}
	if moved := e; func() bool { moved.NotedIn = ""; return sameEntry(moved, e) }() {
		t.Fatal("noted_in cleared reads the same")
	}
}
