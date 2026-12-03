package ledger

import (
	"testing"
	"time"
)

// Origin: ISSUE-118 (2026-12-02): which line has not looked back at its own
// work for how long was not visible. The age runs from the newest self-review
// item's first version; marking it done later must not reset the clock, and
// other lines' reviews or non-items do not count.
func TestLastReviewIsTheNewestSelfReviewItem(t *testing.T) {
	d1 := time.Date(2026, 11, 20, 9, 0, 0, 0, time.UTC)
	d2 := time.Date(2026, 11, 28, 9, 0, 0, 0, time.UTC)
	ver := func(id, line, kind, title string, at time.Time) Version {
		return Version{Entry: Entry{ID: id, Line: line, Kind: kind, Title: title}, At: at}
	}
	old := ver("8-2-comm-desk/I13", "8-2-comm-desk", KindItem, "自评：第一轮", d1)
	newer := ver("8-2-comm-desk/I20", "8-2-comm-desk", KindItem, "Self-review round 2", d2)
	newerDone := newer
	newerDone.At = d2.Add(72 * time.Hour)
	note := ver("8-2-comm-desk/N3", "8-2-comm-desk", KindNote, "自评 notes", d2.Add(96*time.Hour))
	other := ver("5-approvals/I9", "5-approvals", KindItem, "自评", d2.Add(48*time.Hour))
	latest := map[string]Version{old.ID: old, newer.ID: newerDone, note.ID: note, other.ID: other}
	all := map[string][]Version{old.ID: {old}, newer.ID: {newer, newerDone}, note.ID: {note}, other.ID: {other}}
	got := lastReview("8-2-comm-desk", latest, all)
	if got == nil || !got.Equal(d2) {
		t.Fatalf("last review = %v, want %v", got, d2)
	}
	if lastReview("11-station", latest, all) != nil {
		t.Fatal("a line with no self-review has no last review")
	}
	for title, want := range map[string]bool{"自评": true, " self-REVIEW: perf": true, "review": false, "not 自评": false} {
		if isReview(title) != want {
			t.Errorf("isReview(%q) = %v", title, !want)
		}
	}
}
