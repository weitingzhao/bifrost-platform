package ledger

import (
	"context"
	"fmt"
	"testing"
	"time"
)

// Origin: 2026-12-05, the line plan page's release stages read done items
// from done.recent and counted 5 of 10-cockpit's 9 (task
// m_01M93GS7MC6GXN8V2E13MS8FZ5). ?done=all gives every done item, ?done=<round>
// those that were in that round; recent stays the latest five (control).
func TestDoneAllGivesEveryDoneItem(t *testing.T) {
	now := time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/R1": {Entry: Entry{ID: "l/R1", Line: "l", Kind: KindRound, Title: "r1", Started: &now}},
	}
	var commits []Commit
	for i := 1; i <= 9; i++ {
		id := fmt.Sprintf("l/I%d", i)
		work := fmt.Sprintf("W-%d", i)
		e := Entry{ID: id, Line: "l", Kind: KindItem, Title: id, Work: []string{work}}
		if i <= 3 {
			e.Round = "l/R1"
		}
		latest[id] = Version{Entry: e, At: now}
		commits = append(commits, Commit{Repo: "bifrost-platform", SHA: fmt.Sprintf("%040d", i), Work: []string{work}, Landed: true, At: now, ProdAt: now.Add(time.Duration(i) * time.Minute)})
	}
	d := (Routes{}).detail(context.Background(), "l", latest, nil, commits)
	if d.Done.Count != 9 || len(d.Done.Recent) != recentDone || len(d.Done.every) != 9 || d.Done.All != nil {
		t.Fatalf("count %d recent %d every %d all %v", d.Done.Count, len(d.Done.Recent), len(d.Done.every), d.Done.All)
	}
	if got := doneIn(d.Done.every, "all"); len(got) != 9 {
		t.Fatalf("done=all: %d", len(got))
	}
	if got := doneIn(d.Done.every, "l/R1"); len(got) != 3 {
		t.Fatalf("done=l/R1: %d", len(got))
	}
	if got := doneIn(d.Done.every, "l/R2"); len(got) != 0 {
		t.Fatalf("done=l/R2: %d", len(got))
	}
}
