package coord

import (
	"reflect"
	"testing"
	"time"
)

// Task m_01M9769N8QFK66M5DTCYBHMX2S (2026-12-06): 10-cockpit's project
// manager, a temporary seat that works for 10-cockpit, checks deliveries of
// the tasks 10-cockpit sends, but only the sending thread's verdict counted.
// A verdict from any thread of the sender's line counts; one from another
// line's thread still does not.
func TestAVerdictFromTheSendersLineCounts(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	read := at(1)
	const owner, pm, other, desk = "thread:local_cockpit", "thread:local_pm", "thread:local_other", "thread:local_desk"
	mates := LineMates{owner: {"10-cockpit"}, pm: {"ui-pm-r6", "10-cockpit"}, other: {"3-4-verify-release-ci"}}
	spec := &TaskSpec{Task: "t", Repo: "bifrost-platform", Acceptance: "go test ./..."}
	letters := func(judge string) []taskLetter {
		return []taskLetter{
			{id: "m_task", from: owner, to: desk, at: at(0), readAt: &read, typ: "task", spec: spec},
			{id: "m_deliver", from: desk, to: owner, at: at(2), typ: "deliver", taskID: "m_task"},
			{id: "m_verdict", from: judge, to: desk, at: at(3), typ: "note", taskID: "m_task", verdict: "accepted"},
		}
	}
	for _, c := range []struct {
		judge string
		mates LineMates
		want  string
	}{
		{owner, nil, "accepted"},
		{pm, mates, "accepted"},
		{pm, nil, "delivered"},
		{other, mates, "delivered"},
	} {
		if got := TasksOf(letters(c.judge), at(10), nil, c.mates)[0].State; got != c.want {
			t.Errorf("verdict from %s (mates %v): state %q, want %q", c.judge, c.mates != nil, got, c.want)
		}
	}
	if got := mates.Peers(owner); !reflect.DeepEqual(got, []string{pm}) {
		t.Errorf("Peers(owner) = %v, want only the project manager", got)
	}
	if mates.Share(desk, owner) {
		t.Error("a thread the roster does not list shares no line")
	}
}

// The watches read the sender's word the same way (task m_01M9769N8Q, its
// accepting note named the stall, team and overdue watches): a task its
// line's project manager cancelled before it was read is not overdue.
func TestTheWatchesTakeACancelFromTheSendersLine(t *testing.T) {
	t0 := time.Date(2026, 12, 6, 20, 0, 0, 0, time.UTC)
	const owner, pm, desk = "thread:local_cockpit", "thread:local_pm", "thread:local_desk"
	mates := LineMates{owner: {"10-cockpit"}, pm: {"ui-pm-r6", "10-cockpit"}}
	spec := &TaskSpec{Task: "t", Repo: "bifrost-platform", Acceptance: "go test ./...", NeedBy: t0.Add(30 * time.Minute).Format(time.RFC3339)}
	ls := []taskLetter{
		{id: "m_task", from: owner, to: desk, at: t0, typ: "task", spec: spec},
		{id: "m_cancel", from: pm, to: desk, at: t0.Add(5 * time.Minute), typ: "note", taskID: "m_task", verdict: "cancelled"},
	}
	later := t0.Add(2 * time.Hour)
	if got := OverdueTasks(TasksOf(ls, later, nil, mates)); len(got) != 0 {
		t.Errorf("a task its line cancelled reads overdue: %v", got)
	}
	if got := OverdueTasks(TasksOf(ls, later, nil, nil)); len(got) != 1 {
		t.Errorf("without the roster's lines the cancel is not the sender's: overdue %d, want 1", len(got))
	}
}
