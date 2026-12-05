package coord

import (
	"context"
	"testing"
	"time"
)

// Origin: task m_01M93A5YYV9SMYG3032KS9NFWQ, 2026-12-05: from 01:46 to 08:15
// CT six of 10-cockpit's seven side sessions stopped with empty queues while
// its ledger had seven open items, and nothing said so. A team is idle only
// when every side is quiet TaskStallAfter with no open task; it alerts only
// with open items on its opener's lines. Positive control: one side still
// beating, or one with an open task, keeps the team working.
func TestATeamIsIdleWhenEverySideStoppedWithNothingQueued(t *testing.T) {
	now := time.Date(2026, 12, 5, 14, 15, 0, 0, time.UTC)
	ago := func(m int) time.Time { return now.Add(-time.Duration(m) * time.Minute) }
	opener := "thread:local_cockpit"
	sides := []Side{
		{Thread: "local_a", OpenedBy: "local_cockpit", LastBeat: ago(389)},
		{Thread: "local_b", OpenedBy: "local_cockpit", LastBeat: ago(45)},
		{Thread: "local_c", OpenedBy: "local_other", LastBeat: ago(2)},
	}
	teams := TeamsOf(sides, nil, now, nil)
	if len(teams) != 2 || teams[0].Opener != opener || !teams[0].Idle || teams[0].QuietMinutes != 45 || len(teams[0].Sides) != 2 {
		t.Fatalf("idle team: %+v", teams)
	}
	if teams[1].Idle {
		t.Fatalf("a side beating 2 minutes ago keeps its team working: %+v", teams[1])
	}
	WithLines(teams, map[string][]LineOpen{opener: {{Line: "10-cockpit", Open: 7}}})
	if !teams[0].Alert || teams[0].OpenItems != 7 || teams[1].Alert {
		t.Fatalf("alert: %+v", teams)
	}
	// Nothing open on the opener's lines: idle, no alert.
	WithLines(teams, nil)
	if teams[0].Alert {
		t.Fatal("an idle team with no open items alerted")
	}
	// A side with an open task waits on someone: not idle.
	tasks := []Task{{ID: "m_1", From: opener, To: "thread:local_a", At: ago(400), State: "claimed"}}
	if teams := TeamsOf(sides, tasks, now, nil); teams[0].Idle {
		t.Fatalf("a side with an open task: %+v", teams[0])
	}
	// The opener's seat moved: the team follows to the thread that sits it now.
	teams = TeamsOf(sides[:2], nil, now, Successors{opener: "thread:local_cockpit2"})
	if teams[0].Opener != "thread:local_cockpit2" {
		t.Fatalf("opener after succession: %s", teams[0].Opener)
	}
}

// Origin: task m_01M93A5YYV9SMYG3032KS9NFWQ (as above): a thread's newest
// sign is the newest of its mailbox (by thread), heartbeats and commits (by
// session); the opener's ledger is its seats' open lines only. Positive
// control: nothing read at all reads as not read.
func TestSignsAndLinesJoinTheirSources(t *testing.T) {
	ctx := context.Background()
	t0 := time.Date(2026, 12, 5, 14, 0, 0, 0, time.UTC)
	act := ActivityOf(func(context.Context, []string) (map[string]time.Time, error) {
		return map[string]time.Time{"thread:local_a": t0}, nil
	}, func(context.Context) (map[string]time.Time, error) {
		return map[string]time.Time{"local_a": t0.Add(time.Minute), "local_z": t0.Add(time.Hour)}, nil
	}, func(context.Context) (map[string]time.Time, bool) { return nil, false })
	last, read := act(ctx, []string{"thread:local_a"})
	if !read || !last["thread:local_a"].Equal(t0.Add(time.Minute)) || len(last) != 1 {
		t.Fatalf("signs: %v %v", last, read)
	}
	if _, read := ActivityOf(nil, nil, nil)(ctx, []string{"thread:local_a"}); read {
		t.Fatal("no source read reads as read")
	}
	lines := LinesOpenOf(func() map[string][]string {
		return map[string][]string{"thread:local_o": {"10-cockpit", "10-2-x"}}
	}, func(_ context.Context, ls []string) (map[string]LineOpen, error) {
		return map[string]LineOpen{"10-cockpit": {Line: "10-cockpit", Open: 7}, "10-2-x": {Line: "10-2-x"}}, nil
	})
	got, ok := lines(ctx, []string{"thread:local_o", "thread:local_none"})
	if !ok || len(got) != 1 || len(got["thread:local_o"]) != 1 || got["thread:local_o"][0].Open != 7 {
		t.Fatalf("lines: %+v", got)
	}
}
