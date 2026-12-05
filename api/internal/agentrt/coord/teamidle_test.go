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

// Origin: 2026-12-05, the PROD team read: every side of two teams read quiet 9
// to 15 hours while they worked, because the beat Sides gives is the one of
// the session that named the opener. A newer sign from activity moves the
// side's LastBeat; an older one does not; signs not read leave it.
func TestASidesNewestSignCountsAsItsBeat(t *testing.T) {
	now := time.Date(2026, 12, 5, 16, 0, 0, 0, time.UTC)
	old := now.Add(-9 * time.Hour)
	ss := []Side{{Thread: "local_a", OpenedBy: "local_p", LastBeat: old}, {Thread: "local_b", OpenedBy: "local_p", LastBeat: now.Add(-time.Minute)}}
	var asked []string
	activity := func(_ context.Context, threads []string) (map[string]time.Time, bool) {
		asked = threads
		return map[string]time.Time{"thread:local_a": now.Add(-2 * time.Minute), "thread:local_b": old}, true
	}
	WithSigns(context.Background(), ss, activity, nil)
	if !ss[0].LastBeat.Equal(now.Add(-2*time.Minute)) || !ss[1].LastBeat.Equal(now.Add(-time.Minute)) {
		t.Fatalf("beats: %v %v", ss[0].LastBeat, ss[1].LastBeat)
	}
	if len(asked) != 2 || asked[0] != "thread:local_a" {
		t.Fatalf("asked %v", asked)
	}
	if teams := TeamsOf(ss, nil, now, nil); len(teams) != 1 || teams[0].Idle {
		t.Fatalf("a team with a side that moved 2 minutes ago is not idle: %+v", teams)
	}
	ss[0].LastBeat = old
	WithSigns(context.Background(), ss, func(context.Context, []string) (map[string]time.Time, bool) { return nil, false }, nil)
	if !ss[0].LastBeat.Equal(old) {
		t.Fatalf("signs not read moved the beat")
	}
}

// Origin: 2026-12-05 11:32 CT, the plan page read thread 08ecb465 idle:false
// though it had been quiet 712 minutes: it had an open task, which keeps a
// side out of an idle team, and the reading said nothing more. Each side now
// carries why it stands so: an unread task, quiet on a read task, working,
// waiting on its own ask (the Owner's or another thread's), or nothing queued.
// Positive control: an ask of a side that has a task leaves its reason as is.
func TestEachSideSaysWhyItStandsAsItDoes(t *testing.T) {
	now := time.Date(2026, 12, 5, 17, 45, 0, 0, time.UTC)
	ago := func(m int) time.Time { return now.Add(-time.Duration(m) * time.Minute) }
	read := ago(700)
	sides := []Side{
		{Thread: "local_unread", OpenedBy: "local_o", LastBeat: ago(5)},
		{Thread: "local_stuck", OpenedBy: "local_o", LastBeat: ago(712)},
		{Thread: "local_busy", OpenedBy: "local_o", LastBeat: ago(3)},
		{Thread: "local_asked", OpenedBy: "local_o", LastBeat: ago(60)},
		{Thread: "local_owner", OpenedBy: "local_o", LastBeat: ago(60)},
		{Thread: "local_empty", OpenedBy: "local_o", LastBeat: ago(60)},
	}
	tasks := []Task{
		{ID: "m_1", From: "thread:local_o", To: "thread:local_unread", At: ago(30), State: "queued"},
		{ID: "m_2", From: "thread:local_o", To: "thread:local_stuck", At: ago(720), ReadAt: &read, State: "claimed"},
	}
	teams := TeamsOf(sides, tasks, now, nil)
	WithAsks(teams, []OpenAsk{
		{ID: "m_a", From: "thread:local_asked", To: "thread:local_x", At: ago(90)},
		{ID: "m_b", From: "thread:local_asked", To: "owner", At: ago(80)},
		{ID: "m_c", From: "thread:local_owner", To: "owner", At: ago(70)},
		{ID: "m_d", From: "thread:local_stuck", To: "thread:local_x", At: ago(70)},
	}, nil)
	got := map[string]string{}
	for _, s := range teams[0].Sides {
		got[s.Thread] = s.Reason + ">" + s.WaitsOn
	}
	for th, want := range map[string]string{
		"thread:local_unread": "unread_task>", "thread:local_stuck": "quiet_on_task>", "thread:local_busy": "working>",
		"thread:local_asked": "waiting_line>thread:local_x", "thread:local_owner": "waiting_owner>owner", "thread:local_empty": "queue_empty>",
	} {
		if got[th] != want {
			t.Fatalf("%s: %q, want %q (all: %v)", th, got[th], want, got)
		}
	}
}
