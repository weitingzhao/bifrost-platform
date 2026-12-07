package ledger

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/approvalreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
)

// ApprovalsReading answers a standard's reading from the approval readings:
// name to_owner.<kind> (daily, law, six, hardware, decision, no_undo) is how
// many cards of that kind reached the Owner on the last day that has ended
// in zone. The value is computed from the records now, never written.
func ApprovalsReading(records func() ([]approvals.Approval, error), zone string) func(context.Context, ReadingRef) (float64, bool, error) {
	return func(_ context.Context, r ReadingRef) (float64, bool, error) {
		return approvalsOnDay(records, zone, r, 1)
	}
}

// ApprovalsReadingBefore is Evidence.ReadingBefore for the approval
// readings: when the last ended day in zone ended, and the reading's value
// over the day before it, computed from the same records (5-approvals/I41).
func ApprovalsReadingBefore(records func() ([]approvals.Approval, error), zone string) func(context.Context, ReadingRef) (time.Time, *ReadingPoint, error) {
	return func(_ context.Context, r ReadingRef) (time.Time, *ReadingPoint, error) {
		loc, err := time.LoadLocation(zone)
		if err != nil {
			return time.Time{}, nil, err
		}
		at, before := DayEnds(time.Now(), loc)
		v, ok, err := approvalsOnDay(records, zone, r, 2)
		if err != nil || !ok {
			return at, nil, err
		}
		return at, &ReadingPoint{Value: v, At: before}, nil
	}
}

// DayEnds are the ends, in loc, of the last day that has ended before now
// (its next midnight) and of the day before it: the at of a reading over
// the last ended day and of its previous value.
func DayEnds(now time.Time, loc *time.Location) (last, before time.Time) {
	n := now.In(loc)
	last = time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, loc)
	return last.UTC(), last.AddDate(0, 0, -1).UTC()
}

// approvalsOnDay is an approvals reading over the day back days before
// today in zone (1: yesterday).
func approvalsOnDay(records func() ([]approvals.Approval, error), zone string, r ReadingRef, back int) (float64, bool, error) {
	if r.Source != "approvals" || records == nil {
		return 0, false, nil
	}
	kind, ok := strings.CutPrefix(r.Name, "to_owner.")
	if !ok {
		return 0, false, fmt.Errorf("approvals readings are to_owner.<kind>")
	}
	loc, err := time.LoadLocation(zone)
	if err != nil {
		return 0, false, err
	}
	items, err := records()
	if err != nil {
		return 0, false, err
	}
	now := time.Now()
	day := now.In(loc).AddDate(0, 0, -back).Format("2006-01-02")
	rd := approvalreadings.Compute(items, loc, now)
	for _, d := range rd.Days {
		if d.Day != day {
			continue
		}
		t := d.ToOwner
		lists := map[string][]int{"daily": t.Daily, "law": t.Law, "six": t.Six, "hardware": t.Hardware, "decision": t.Decision, "no_undo": t.NoUndo}
		list, known := lists[kind]
		if !known {
			return 0, false, fmt.Errorf("no approvals reading %s", r.Name)
		}
		return float64(len(list)), true, nil
	}
	// A day with no card at all has no row; it is 0 when the records
	// reach back past its start.
	if oldest, err := time.Parse(time.RFC3339Nano, rd.Oldest); err == nil {
		start, _ := time.ParseInLocation("2006-01-02", day, loc)
		if !oldest.After(start) {
			return 0, true, nil
		}
	}
	return 0, false, fmt.Errorf("the approval records do not reach back to %s", day)
}
