package approvalreadings

import (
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
	got := ComputeWaits(cards, qs, now)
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
	if none := ComputeWaits(nil, nil, now); none.CompleteRatio != nil || len(none.Waits) != 0 {
		t.Fatalf("no waits: %+v", none)
	}
}
