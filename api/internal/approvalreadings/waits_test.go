package approvalreadings

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// LAW-6 八 and s16 (#797, 2026-11-30): every wait carries what, since, until
// and whom to call; the reading counts the waits with all four and the ones
// past their end with no bell. Cards and questions carry the four.
func TestWaitsComeFromPendingCardsAndOpenQuestions(t *testing.T) {
	now := time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC)
	cards := []approvals.Approval{
		{Number: 1, Action: "ib_mode", Status: approvals.StatusPending, CreatedAt: now.Add(-2 * time.Hour), ExpiresAt: now.Add(time.Hour), Requester: "seat-a"},
		{Number: 2, Action: "ib_mode", Status: approvals.StatusPending, CreatedAt: now.Add(-3 * time.Hour), ExpiresAt: now.Add(-time.Minute)},
		{Number: 3, Action: "ib_mode", Status: approvals.StatusExecuted, CreatedAt: now.Add(-time.Hour)},
		{Number: 4, Action: "ib_mode", Status: approvals.StatusPending, CreatedAt: now, ExpiresAt: now.Add(time.Hour), Drill: true},
	}
	qs := []questions.Question{
		{Number: 7, Status: questions.StatusOpen, Title: "which", CreatedAt: now.Add(-time.Hour)}, // no end: incomplete
		{Number: 8, Status: questions.StatusAnswered, CreatedAt: now.Add(-time.Hour)},
	}
	got := ComputeWaits(cards, qs, nil, now)
	if len(got.Waits) != 3 {
		t.Fatalf("waits = %+v", got.Waits)
	}
	if got.Waits[0].Ref != "#2" || !got.Waits[0].Overdue || got.Waits[1].Ref != "#1" || got.Waits[1].Overdue || got.Waits[2].Ref != "q#7" || got.Waits[2].Complete {
		t.Fatalf("order, overdue or completeness wrong: %+v", got.Waits)
	}
	if got.CompleteRatio == nil || *got.CompleteRatio < 0.66 || *got.CompleteRatio > 0.67 || got.OverdueNotRung != 1 {
		t.Fatalf("complete ratio %v, overdue not rung %d", got.CompleteRatio, got.OverdueNotRung)
	}
	// Positive control: nothing waited on reads as no ratio, not as 0 or 1.
	if none := ComputeWaits(nil, nil, nil, now); none.CompleteRatio != nil || len(none.Waits) != 0 {
		t.Fatalf("no waits: %+v", none)
	}
}

// The coordination desk's seat status carries a wait in four parts since
// 2026-11-30 (bf455125): a seat that gives it is a complete wait, overdue past
// since+max_minutes; one that says waiting_on alone is a wait with its parts
// missing; a seat that waits on nothing is no wait.
func TestSeatsWaitWithFourPartsOrWithout(t *testing.T) {
	now := time.Date(2026, 11, 30, 14, 0, 0, 0, time.UTC)
	seats := []SeatWait{
		{Seat: "roster:a", HasWait: true, What: "roster:b", Since: now.Add(-2 * time.Hour), MaxMinutes: 60, EscalateTo: "seat:chief_of_staff"},
		{Seat: "roster:b", WaitingOn: "CI"},
		{Seat: "roster:c"},
	}
	got := ComputeWaits(nil, nil, seats, now)
	if len(got.Waits) != 2 {
		t.Fatalf("waits = %+v", got.Waits)
	}
	var full, bare Wait
	for _, w := range got.Waits {
		if w.Ref == "roster:a" {
			full = w
		} else {
			bare = w
		}
	}
	if !full.Complete || !full.Overdue || full.WaitingFor != "roster:b" || full.EscalateTo != "seat:chief_of_staff" {
		t.Fatalf("four-part seat wait = %+v", full)
	}
	if bare.Complete || bare.Overdue || bare.WaitingFor != "CI" {
		t.Fatalf("waiting_on only = %+v", bare)
	}
	if got.OverdueNotRung != 1 || got.CompleteRatio == nil || *got.CompleteRatio != 0.5 {
		t.Fatalf("ratio %v overdue %d", got.CompleteRatio, got.OverdueNotRung)
	}
}

// Origin: 2026-12-02, the audit line's s16 reading: a seat status whose
// waiting_on was the literal "none" was counted as a wait missing its four
// parts, so the complete share read 1 of 2.
func TestWaitingOnNoneIsNoWait(t *testing.T) {
	now := time.Date(2026, 12, 2, 22, 0, 0, 0, time.UTC)
	got := ComputeWaits(nil, nil, []SeatWait{{Seat: "0-foundation", WaitingOn: "none"}, {Seat: "x", WaitingOn: " 无。"}}, now)
	if len(got.Waits) != 0 {
		t.Fatalf("none counted as a wait: %+v", got.Waits)
	}
	// Positive control for the line above: a real waiting_on text is a wait.
	got = ComputeWaits(nil, nil, []SeatWait{{Seat: "x", WaitingOn: "the audit's verdict"}}, now)
	if len(got.Waits) != 1 || got.Waits[0].Complete {
		t.Fatalf("a real wait: %+v", got.Waits)
	}
}

// 2026-12-09: the waits card showed thread:local_… for who waits, which no
// person reads; a thread no seat has keeps no name.
func TestWaitsRouteNamesSeats(t *testing.T) {
	rt := WaitsRoute{
		Seats: func() ([]SeatWait, error) {
			return []SeatWait{{Seat: "thread:local_a", HasWait: true, What: "x", Since: time.Now(), MaxMinutes: 5, EscalateTo: "thread:local_b"}}, nil
		},
		SeatOf: func(session string) string { return map[string]string{"local_a": "0-foundation"}[session] },
	}
	rec := httptest.NewRecorder()
	rt.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/", nil))
	if s := rec.Body.String(); !strings.Contains(s, `"waiter_seat":"0-foundation"`) || strings.Contains(s, "escalate_seat") {
		t.Fatal(s)
	}
}
