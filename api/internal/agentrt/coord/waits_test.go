package coord

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05 12:03 CT, the stall watch wrote seat.task.stalled
// (m_01M93JK7M7) for a taker that was waiting on its ci-full run, and the plan
// page (10-cockpit/I24) could not tell a side waiting on CI from one that
// stopped. A thread whose commit a CI run or landing tests, started on the
// bus and not finished, waits on CI; the thread holding the release window by
// its newest change waits on the window. Controls: a finished run, a commit
// no run tests, a released or expired window, a thread queued behind the holder.
func TestASideWaitingOnCIOrTheWindowIsNotQuiet(t *testing.T) {
	started := []eventlog.Row{
		{Stream: "ci:ci-platform-a", Body: map[string]any{"commit": "aaa"}},
		{Stream: "ci:land-b", Body: map[string]any{"commit": "bbb"}},
		{Stream: "ci:ci-platform-done", Body: map[string]any{"commit": "done"}},
	}
	finished := []eventlog.Row{{Stream: "ci:ci-platform-done"}}
	cs := []SessionCommit{
		{Session: "local_ci", SHA: "aaa"}, {Session: "local_land", SHA: "bbb"},
		{Session: "local_done", SHA: "done"}, {Session: "local_other", SHA: "ccc"}, {Session: "", SHA: "aaa"},
	}
	got := ciWaits(started, finished, cs)
	if !got["thread:local_ci"] || !got["thread:local_land"] || len(got) != 2 {
		t.Fatalf("ciWaits = %v", got)
	}
	held := []eventlog.Row{{Body: map[string]any{"who": "local_a", "change": "released"}}, {Body: map[string]any{"who": "local_b", "change": "held"}}}
	queued := append(held[:2:2], eventlog.Row{Body: map[string]any{"who": "local_c", "change": "queued"}})
	expired := append(held[:2:2], eventlog.Row{Body: map[string]any{"who": "local_b", "change": "expired"}})
	if windowHolder(held) != "thread:local_b" || windowHolder(held[:1]) != "" || windowHolder(nil) != "" ||
		windowHolder(queued) != "thread:local_b" || windowHolder(expired) != "" {
		t.Fatalf("holder: %q", windowHolder(held))
	}

	now := time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)
	ago := func(m int) time.Time { return now.Add(-time.Duration(m) * time.Minute) }
	sides := []Side{
		{Thread: "local_ci", OpenedBy: "local_o", LastBeat: ago(60)},
		{Thread: "local_b", OpenedBy: "local_o", LastBeat: ago(60)},
		{Thread: "local_quiet", OpenedBy: "local_p", LastBeat: ago(60)},
		{Thread: "local_working", OpenedBy: "local_p", LastBeat: ago(1)},
	}
	teams := TeamsOf(sides, nil, now, nil)
	if !teams[0].Idle {
		t.Fatalf("before the waits the team reads idle: %+v", teams[0])
	}
	WithWaits(teams, Waits{"thread:local_ci": SideWaitingCI, "thread:local_b": SideWaitingWindow, "thread:local_working": SideWaitingCI}, nil)
	if teams[0].Idle || teams[0].IdleSince != nil || teams[0].Sides[0].Reason != SideWaitingWindow || teams[0].Sides[1].Reason != SideWaitingCI || teams[0].Sides[0].Idle {
		t.Fatalf("a team waiting on CI and the window: %+v", teams[0])
	}
	if teams[1].Sides[1].Reason != SideWorking {
		t.Fatalf("a working side keeps its reason: %+v", teams[1].Sides)
	}
}
