package coord

import (
	"testing"
	"time"
)

// 2026-12-02, LANE-COMMTASK: work handed by note letters had no state, no
// queue and no cancel, and a waiting order looked like an unanswered letter.
// A task letter's state is read from the letters about it; these cases pin
// each state and the queue order.
func TestTaskStatesAreReadFromTheLettersAboutThem(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	read := func(m int) *time.Time { x := at(m); return &x }
	id := func(n byte) string { return "m_01M8WZ3TEC5HPQCHK0RC0MXCX" + string(rune('A'+n)) }
	spec := func(p, needBy string) *TaskSpec {
		return &TaskSpec{Task: "t", Repo: "bifrost-platform", Acceptance: "go test ./...", Priority: p, NeedBy: needBy}
	}
	const desk, line = "thread:local_desk", "thread:local_line"
	ls := []taskLetter{
		{id: id(0), from: line, to: desk, at: at(0), typ: "task", spec: spec("", "")},                                          // queued, normal
		{id: id(1), from: line, to: desk, at: at(1), typ: "task", spec: spec("urgent", "")},                                    // queued, urgent: first
		{id: id(2), from: line, to: desk, at: at(2), readAt: read(3), typ: "task", spec: spec("", "")},                         // claimed
		{id: id(3), from: line, to: desk, at: at(3), readAt: read(4), typ: "task", spec: spec("", "")},                         // delivered, then accepted
		{id: id(4), from: line, to: desk, at: at(4), typ: "task", spec: spec("", "")},                                          // cancelled before read
		{id: id(5), from: line, to: desk, at: at(5), readAt: read(6), typ: "task", spec: spec("", "")},                         // cancel after read stands claimed
		{id: id(6), from: line, to: desk, at: at(6), typ: "task", spec: spec("", t0.Add(30*time.Minute).Format(time.RFC3339))}, // expired
		{id: id(7), from: line, to: desk, at: at(7), typ: "task", spec: spec("whenever", "")},                                  // raised to urgent, after id(1)
		{id: id(8), from: desk, to: line, at: at(10), typ: "deliver", taskID: id(3)},
		{id: id(9), from: line, to: desk, at: at(11), typ: "note", taskID: id(3), verdict: "accepted"},
		{id: id(10), from: line, to: desk, at: at(12), typ: "note", taskID: id(4), verdict: "cancelled"},
		{id: id(11), from: line, to: desk, at: at(13), typ: "note", taskID: id(5), verdict: "cancelled"},
		{id: id(12), from: line, to: desk, at: at(14), typ: "note", taskID: id(7), priority: "urgent"},
		{id: id(13), from: desk, to: line, at: at(15), typ: "note", taskID: id(4), verdict: "accepted"}, // the receiver cannot accept
	}
	got := map[string]Task{}
	for _, tk := range TasksOf(ls, t0.Add(time.Hour)) {
		got[tk.ID] = tk
	}
	want := []struct {
		n        byte
		state    string
		position int
	}{{0, "queued", 3}, {1, "queued", 1}, {2, "claimed", 0}, {3, "accepted", 0}, {4, "cancelled", 0}, {5, "claimed", 0}, {6, "expired", 0}, {7, "queued", 2}}
	if len(got) != len(want) {
		t.Fatalf("read %d tasks, want %d", len(got), len(want))
	}
	for _, w := range want {
		tk := got[id(w.n)]
		if tk.State != w.state || tk.Position != w.position {
			t.Errorf("task %d: state %q position %d, want %q %d", w.n, tk.State, tk.Position, w.state, w.position)
		}
	}
	if !got[id(5)].CancelLate {
		t.Error("a cancel sent after the read is not marked late")
	}
	if got[id(3)].Delivery != id(8) || got[id(3)].WaitedSeconds != 7*60 {
		t.Errorf("delivered task: delivery %q waited %ds, want %q 420s", got[id(3)].Delivery, got[id(3)].WaitedSeconds, id(8))
	}
	if got[id(6)].Overdue {
		t.Error("an expired task is not open, so not overdue")
	}
}

// A claimed task past its need_by is overdue; one without need_by never is.
func TestAClaimedTaskPastItsNeedByIsOverdue(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	r := t0.Add(time.Minute)
	ls := []taskLetter{
		{id: "m_01M8WZ3TEC5HPQCHK0RC0MXCXA", from: "thread:local_a", to: "thread:local_b", at: t0, readAt: &r, typ: "task",
			spec: &TaskSpec{Task: "t", Repo: "r", Acceptance: "a", NeedBy: t0.Add(10 * time.Minute).Format(time.RFC3339)}},
		{id: "m_01M8WZ3TEC5HPQCHK0RC0MXCXB", from: "thread:local_a", to: "thread:local_b", at: t0, readAt: &r, typ: "task",
			spec: &TaskSpec{Task: "t", Repo: "r", Acceptance: "a"}},
	}
	ts := TasksOf(ls, t0.Add(time.Hour))
	if !ts[0].Overdue || ts[1].Overdue {
		t.Errorf("overdue %v %v, want true false", ts[0].Overdue, ts[1].Overdue)
	}
}
