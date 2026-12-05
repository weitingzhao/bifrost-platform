package ledger

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 事故 2026-12-05: includes was added to Entry and body() but not to the
// event vocabulary, so the first round written with includes on PROD got a
// 500 from the event log; no test appended such a body. Every field body()
// writes is checked against the declared vocabulary here, an entry with
// every field set. Positive control: a body with a field nobody declared
// is refused.
func TestEveryBodyFieldIsDeclared(t *testing.T) {
	at := time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)
	e := Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "t", Text: "x", Measure: "m", Parent: "l/G1",
		WaitingOn: "w", Request: "approval:1", Standards: []string{"l/S1"}, Work: []string{"W-1"},
		Commits: []string{"r@abcdef0"}, Superseded: []string{"r@abcdef0="}, Dropped: "d", Refs: []string{"x"},
		DeliveredBy: []string{"m/I1"}, More: true, Wait: &Wait{What: "w", Since: at, MaxMinutes: 1, EscalateTo: "e"},
		HandedTo: &Handed{Line: "m", At: at}, Reading: &ReadingRef{Source: "evaluation", Name: "n", Target: 1},
		Revisit: "r", Round: "l/R1", Goals: []string{"l/G1"}, Includes: []string{"m/I1"},
		PlannedStart: &at, Started: &at, Ended: &at, DecidedBy: "m_1"}
	b := e.body()
	b["version"] = 1
	if err := eventlog.CheckBody(EventType, b); err != nil {
		t.Fatalf("a field body() writes is not declared: %v", err)
	}
	b["nobody_declared"] = "x"
	if err := eventlog.CheckBody(EventType, b); err == nil {
		t.Fatal("CheckBody let an undeclared field through")
	}
}
