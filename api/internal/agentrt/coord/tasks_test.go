package coord

import (
	"reflect"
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
	for _, tk := range TasksOf(ls, t0.Add(time.Hour), nil, nil) {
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

// A sender that sees the work done may accept it before the deliver letter:
// the task closes, so no stall rings for it (m_01M9FJ5H8A6QXBDBGRDGE09DX2,
// rung 27 minutes after it was accepted). A return needs a delivery.
func TestAnAcceptBeforeTheDeliveryClosesTheTask(t *testing.T) {
	t0 := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	const from, to, id = "thread:local_a", "thread:local_b", "m_01M8WZ3TEC5HPQCHK0RC0MXCXA"
	r := at(1)
	for _, c := range []struct{ verdict, state string }{{"accepted", "accepted"}, {"returned", "claimed"}} {
		got := TasksOf([]taskLetter{
			{id: id, from: from, to: to, at: t0, readAt: &r, typ: "task", spec: &TaskSpec{Task: "t", Repo: "r", Acceptance: "a"}},
			{id: "m_01M8WZ3TEC5HPQCHK0RC0MXCXB", from: from, to: to, at: at(5), typ: "note", taskID: id, verdict: c.verdict},
		}, at(60), nil, nil)[0]
		if got.State != c.state {
			t.Errorf("%s before a delivery: state %q, want %q", c.verdict, got.State, c.state)
		}
		if c.state == "accepted" && got.WaitedSeconds != 5*60 {
			t.Errorf("accepted task waited %ds, want 300: to its verdict", got.WaitedSeconds)
		}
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
	ts := TasksOf(ls, t0.Add(time.Hour), nil, nil)
	if !ts[0].Overdue || ts[1].Overdue {
		t.Errorf("overdue %v %v, want true false", ts[0].Overdue, ts[1].Overdue)
	}
}

// A queued task is late once unread past MailUnheardAfter, and never once read
// (asked for by the audit and UI lines, whose pages each judged it).
func TestAQueuedTaskUnreadTooLongIsLate(t *testing.T) {
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	read := now.Add(-time.Minute)
	for _, tc := range []struct {
		name   string
		age    time.Duration
		readAt *time.Time
		late   bool
	}{
		{"just under", MailUnheardAfter - time.Second, nil, false},
		{"at the threshold", MailUnheardAfter, nil, false},
		{"just over", MailUnheardAfter + time.Second, nil, true},
		{"claimed", 2 * MailUnheardAfter, &read, false},
	} {
		got := TasksOf([]taskLetter{{id: "m_1", from: "thread:a", to: "thread:b", at: now.Add(-tc.age), readAt: tc.readAt, typ: "task", spec: &TaskSpec{Task: "x"}}}, now, nil, nil)
		if len(got) != 1 || got[0].Late != tc.late {
			t.Errorf("%s: %+v, want late %v", tc.name, got, tc.late)
		}
	}
}

// 2026-12-03, LANE-COMMTASK, found on PROD by the work desk: a task an old
// desk read as an ordinary letter would never be delivered, and its sender
// could not close it (cancelled holds only before the read, returned needs a
// delivery). withdrawn closes a read task before a delivery; after a
// delivery it changes nothing.
func TestASenderWithdrawsAReadTaskBeforeADelivery(t *testing.T) {
	t0 := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	r := t0.Add(time.Minute)
	id := func(n byte) string { return "m_01M8WZ3TEC5HPQCHK0RC0MXCX" + string(rune('A'+n)) }
	const a, b = "thread:local_a", "thread:local_b"
	spec := &TaskSpec{Task: "t", Repo: "r", Acceptance: "a", NeedBy: t0.Add(10 * time.Minute).Format(time.RFC3339)}
	ls := []taskLetter{
		{id: id(0), from: a, to: b, at: t0, readAt: &r, typ: "task", spec: spec},
		{id: id(1), from: a, to: b, at: t0, readAt: &r, typ: "task", spec: spec},
		{id: id(2), from: a, to: b, at: t0, readAt: &r, typ: "task", spec: spec},
		{id: id(3), from: a, to: b, at: t0.Add(5 * time.Minute), typ: "note", taskID: id(0), verdict: "withdrawn"},
		{id: id(5), from: b, to: a, at: t0.Add(6 * time.Minute), typ: "deliver", taskID: id(2)},
		{id: id(6), from: a, to: b, at: t0.Add(7 * time.Minute), typ: "note", taskID: id(2), verdict: "withdrawn"},
	}
	ts := TasksOf(ls, t0.Add(time.Hour), nil, nil)
	if ts[0].State != "withdrawn" || ts[0].Overdue || ts[0].WaitedSeconds != 300 {
		t.Errorf("withdrawn by its sender: state %q overdue %v waited %d, want withdrawn false 300", ts[0].State, ts[0].Overdue, ts[0].WaitedSeconds)
	}
	if ts[1].State != "claimed" || !ts[1].Overdue {
		t.Errorf("not withdrawn: state %q overdue %v, want claimed true", ts[1].State, ts[1].Overdue)
	}
	if ts[2].State != "delivered" {
		t.Errorf("withdrawn after a delivery: state %q, want delivered", ts[2].State)
	}
	if got := OverdueTasks(ts); len(got) != 1 || got[0].ID != id(1) {
		t.Errorf("overdue %v, want only the task not withdrawn", got)
	}
}

// 2026-12-05, UI chief of staff (task m_01M925T5JVCBCAGTX4G0ANM6FD follow-up):
// a line's Handed out could not say what each task cost, though every deliver
// letter carries a cost part. A task reads its receiver's first deliver
// letter's cost (masked); a status letter naming it, or a deliver by another
// actor, gives none. Positive control: a task with no deliver letter has no cost.
func TestTaskCostIsItsDeliverLettersCost(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	at := func(m int) time.Time { return t0.Add(time.Duration(m) * time.Minute) }
	const a, b, c = "m_01M8WZ3TEC5HPQCHK0RC0MXCXA", "m_01M8WZ3TEC5HPQCHK0RC0MXCXB", "m_01M8WZ3TEC5HPQCHK0RC0MXCXC"
	const desk, line = "thread:local_desk", "thread:local_line"
	spec := &TaskSpec{Task: "t", Repo: "r", Acceptance: "x"}
	ls := []taskLetter{
		{id: a, from: line, to: desk, at: at(0), typ: "task", spec: spec},
		{id: b, from: line, to: desk, at: at(1), typ: "task", spec: spec},
		{id: "m_s", from: desk, to: line, at: at(2), typ: "status", taskID: a, cost: "not this"},
		{id: "m_o", from: "thread:local_other", to: line, at: at(3), typ: "deliver", taskID: a, cost: "nor this", unverified: "nor this"},
		{id: "m_d", from: desk, to: line, at: at(4), typ: "deliver", taskID: a, cost: "45 min, Owner 0", unverified: "PROD not read"},
		{id: "m_d2", from: desk, to: line, at: at(5), typ: "deliver", taskID: a, cost: "later", unverified: "later"},
		{id: c, from: line, to: desk, at: at(6), typ: "task", spec: spec},
	}
	got := map[string]Task{}
	for _, tk := range TasksOf(ls, at(10), nil, nil) {
		got[tk.ID] = tk
	}
	if got[a].Cost != "45 min, Owner 0" {
		t.Errorf("delivered task cost %q, want the first deliver letter's", got[a].Cost)
	}
	if got[b].Cost != "" || got[c].Cost != "" {
		t.Errorf("tasks with no deliver letter: %q %q, want none", got[b].Cost, got[c].Cost)
	}
	// 2026-12-05, UI chief of staff's task m_01M92SXRV1XCC3ND1AEFP293P1: the
	// plan page shows what a delivery left unverified, read the same way.
	if got[a].Unverified != "PROD not read" || got[b].Unverified != "" {
		t.Errorf("unverified %q and %q, want the first deliver letter's and none", got[a].Unverified, got[b].Unverified)
	}
}

// 2026-12-04, Console line's letter m_01M928CESTTCF651PDMDXB9DB6: a status
// letter of the receiver naming a task marked it delivered, and a chief of
// staff's order read delivered before any delivery. Positive control:
// without the type check this task reads delivered.
func TestAReceiversStatusLetterDoesNotDeliver(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 20, 0, 0, 0, time.UTC)
	const desk, line = "thread:local_desk", "thread:local_line"
	id := "m_01M8WZ3TEC5HPQCHK0RC0MXCXA"
	ls := []taskLetter{
		{id: id, from: line, to: desk, at: t0, readAt: &t0, typ: "task", spec: &TaskSpec{Task: "t", Repo: "r", Acceptance: "a"}},
		{id: "m_01M8WZ3TEC5HPQCHK0RC0MXCXB", from: desk, to: line, at: t0.Add(time.Minute), typ: "status", taskID: id},
	}
	tk := TasksOf(ls, t0.Add(time.Hour), nil, nil)[0]
	if tk.State != "claimed" || tk.Delivery != "" {
		t.Fatalf("a status letter delivered the task: state %q delivery %q", tk.State, tk.Delivery)
	}
}

// 2026-12-05, approvals line's letter m_01M92Y7E3NE4G3D1AQG0PRMKP0 (5-approvals/I11):
// a Codex run the work desk starts is a new thread no roster names, so the
// ledger cannot tell it works for the line that sent the order. The desk's
// letter naming the task (task_id, or reply_to as its "taken" note does) and
// an executor makes that thread the task's executor; a letter of anyone else
// naming one does not, nor one after the delivery. Positive control: the
// last case reads the receiver as executor, the default.
func TestTheReceiverNamesTheTasksExecutor(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	const desk, line, codex, other = "thread:local_desk", "thread:local_line", "thread:01a244bd-93db-75d0-a2f8-25048d32ebd9", "thread:local_other"
	a, b := "m_01M92Y7E3NE4G3D1AQG0PRMKA0", "m_01M92Y7E3NE4G3D1AQG0PRMKB0"
	spec := &TaskSpec{Task: "t", Repo: "r", Acceptance: "a"}
	ls := []taskLetter{
		{id: a, from: line, to: desk, at: t0, readAt: &t0, typ: "task", spec: spec},
		{id: b, from: line, to: desk, at: t0, readAt: &t0, typ: "task", spec: spec},
		{id: "m_01M92Y7E3NE4G3D1AQG0PRMK01", from: other, to: line, at: t0.Add(time.Minute), typ: "note", taskID: a, executor: other},
		{id: "m_01M92Y7E3NE4G3D1AQG0PRMK02", from: desk, to: line, at: t0.Add(2 * time.Minute), typ: "note", replyTo: a, executor: codex},
		{id: "m_01M92Y7E3NE4G3D1AQG0PRMK03", from: desk, to: line, at: t0.Add(3 * time.Minute), typ: "deliver", taskID: b},
		{id: "m_01M92Y7E3NE4G3D1AQG0PRMK04", from: desk, to: line, at: t0.Add(4 * time.Minute), typ: "status", taskID: b, executor: codex},
	}
	tasks := TasksOf(ls, t0.Add(time.Hour), nil, nil)
	if tasks[0].Executor != codex || tasks[0].State != "claimed" {
		t.Fatalf("the desk named the executor in reply to the order: %+v", tasks[0])
	}
	if tasks[1].Executor != desk {
		t.Fatalf("a task's executor named after its delivery: %q, want its receiver", tasks[1].Executor)
	}
}

func TestAnExecutorIsAThread(t *testing.T) {
	var l taskLetter
	parseTaskLetter(&l, []byte(`{"v":1,"type":"status","summary":"s","task_id":"m_01M92Y7E3NE4G3D1AQG0PRMKA0","executor":"roster:3-ci"}`))
	if l.executor != "" {
		t.Fatalf("executor %q from a roster address", l.executor)
	}
	parseTaskLetter(&l, []byte(`{"v":1,"type":"status","summary":"s","reply_to":"m_01M92Y7E3NE4G3D1AQG0PRMKA0","executor":"thread:01a244bd-93db-75d0-a2f8-25048d32ebd9"}`))
	if l.executor == "" || l.replyTo == "" {
		t.Fatalf("a thread executor in reply to an order: %+v", l)
	}
}

// 2026-12-05, letter m_01M93WMX9V: a task's scope (the paths it may change)
// is read back as its sender wrote it, so the readings can match the work.
func TestATasksScopeIsReadBack(t *testing.T) {
	var l taskLetter
	parseTaskLetter(&l, []byte(`{"v":1,"type":"task","summary":"s","task":{"task":"t","repo":"bifrost-platform","acceptance":"a","scope":["api/internal/bus/","mcp/platform/src/"]}}`))
	if l.spec == nil || !reflect.DeepEqual(l.spec.Scope, []string{"api/internal/bus/", "mcp/platform/src/"}) {
		t.Fatalf("scope read as %+v", l.spec)
	}
}
