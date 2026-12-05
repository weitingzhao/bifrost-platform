package ledger

import (
	"testing"
	"time"
)

// Origin 2026-12-04: the Owner saw the CI line's plan block with the right
// counts but no sign of movement; the page needed what moved each day and
// must not count it itself (m_01M91RD6SJV4C767FNCBWZSVCD). Days are Chicago
// dates: a commit released 03:00 UTC on 12-04 counts on 12-03. An item
// finishes on the day its last commit goes live; one with a commit not yet
// live does not finish; a commit two items name counts once.
func TestDailyCountsReachAndFinishByChicagoDay(t *testing.T) {
	line := "3-4-verify-release-ci"
	utc := func(d, h int) time.Time { return time.Date(2026, 12, d, h, 0, 0, 0, time.UTC) }
	item := func(id string, at time.Time, work ...string) Version {
		return Version{Entry: Entry{ID: line + "/" + id, Line: line, Kind: KindItem, Title: id, Work: work}, Version: 1, At: at}
	}
	a, b, other := item("I1", utc(3, 15), "W-A"), item("I2", utc(4, 15), "W-B", "W-A"), item("I3", utc(4, 16), "W-C")
	other.Line = "elsewhere"
	latest := map[string]Version{a.ID: a, b.ID: b, other.ID: other}
	all := map[string][]Version{a.ID: {a}, b.ID: {b}, other.ID: {other}}
	commits := []Commit{
		{Repo: "p", SHA: "1", Work: []string{"W-A"}, Landed: true, ProdAt: utc(4, 3)},  // 12-03 21:00 Chicago
		{Repo: "p", SHA: "2", Work: []string{"W-A"}, Landed: true, ProdAt: utc(4, 18)}, // 12-04
		{Repo: "p", SHA: "3", Work: []string{"W-B"}, Landed: true},                     // not live
		{Repo: "p", SHA: "4", Work: []string{"W-C"}, Landed: true, ProdAt: utc(4, 18)}, // another line
	}
	got := daily(line, 3, utc(5, 1), latest, all, commits) // 12-04 19:00 Chicago
	want := []DayView{
		{Day: "2026-12-02"},
		{Day: "2026-12-03", CommitsReachedProd: 1, EntriesWritten: 1},
		{Day: "2026-12-04", CommitsReachedProd: 1, ItemsDone: 1, EntriesWritten: 1},
	}
	if len(got) != len(want) {
		t.Fatalf("daily = %+v", got)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("day %d = %+v, want %+v", i, got[i], want[i])
		}
	}
	if all3 := daily("", 1, utc(5, 1), latest, all, commits); all3[0].CommitsReachedProd != 2 || all3[0].EntriesWritten != 2 {
		t.Fatalf("every line today = %+v, want 2 commits (2 and 4), 2 writes", all3[0])
	}
	if daily(line, 0, utc(5, 1), latest, all, commits) != nil {
		t.Fatal("no ?days= gives no daily rows")
	}
}
