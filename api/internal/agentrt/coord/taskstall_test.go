package coord

import (
	"testing"
	"time"
)

// Origin: task m_01M92R8KMZYR7N7TQCP7X3YXVH, 2026-12-05: a taker finished one
// piece of work and stopped with tasks still queued; nobody heard until the
// Owner asked. A taker with a sign within TaskStallAfter is working; one
// quiet longer, on a task older than that, is stalled; a closed task has no
// stall.
func TestAnOpenTasksTakerIsWorkingOrStalled(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	ago := func(m int) *time.Time { x := now.Add(-time.Duration(m) * time.Minute); return &x }
	open := Task{ID: "m_1", From: "thread:local_s", To: "thread:local_t", At: *ago(90), State: "queued"}
	if s := StallOf(open, ago(5), now); !s.Working || s.Stalled {
		t.Fatalf("a sign 5 minutes ago: %+v", s)
	}
	if s := StallOf(open, ago(45), now); s.Working || !s.Stalled || s.QuietMinutes != 45 {
		t.Fatalf("quiet 45 minutes: %+v", s)
	}
	if s := StallOf(open, nil, now); !s.Stalled || s.QuietMinutes != 90 {
		t.Fatalf("no sign at all, task 90 minutes old: %+v", s)
	}
	fresh := open
	fresh.At = *ago(10)
	if s := StallOf(fresh, nil, now); s.Stalled {
		t.Fatalf("a task 10 minutes old is not yet stalled: %+v", s)
	}
	done := open
	done.State = "delivered"
	if s := StallOf(done, ago(300), now); s.Stalled || s.Working {
		t.Fatalf("a delivered task: %+v", s)
	}
	// The taker's seat moved: the present thread's signs count.
	tasks := []Task{open}
	WithStalls(tasks, map[string]time.Time{"thread:local_t2": *ago(2)}, now, Successors{"thread:local_t": "thread:local_t2"})
	if tasks[0].Stall == nil || !tasks[0].Stall.Working {
		t.Fatalf("the present thread's sign: %+v", tasks[0].Stall)
	}
}

// Origin: 2026-12-05, one sender got seven seat.task.stalled letters in one
// burst, one per task to the same quiet taker. A sender's stalled tasks to one
// taker are one event naming all of them, oldest first; another taker or
// another sender is its own; a working task is in none.
func TestStalledTasksAreOneEventPerSenderAndTaker(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	ago := func(m int) time.Time { return now.Add(-time.Duration(m) * time.Minute) }
	stalled := &Stall{Stalled: true, QuietMinutes: 40}
	tasks := []Task{
		{ID: "m_b", From: "thread:local_s", To: "thread:local_t", At: ago(50), State: "queued", Stall: stalled},
		{ID: "m_a", From: "thread:local_s", To: "thread:local_t", At: ago(90), State: "claimed", Stall: stalled},
		{ID: "m_c", From: "thread:local_s", To: "thread:local_u", At: ago(60), State: "queued", Stall: stalled},
		{ID: "m_d", From: "thread:local_r", To: "thread:local_t", At: ago(70), State: "queued", Stall: stalled},
		{ID: "m_e", From: "thread:local_s", To: "thread:local_t", At: ago(80), State: "queued", Stall: &Stall{Working: true}},
	}
	gs := stallGroups(tasks, nil)
	if len(gs) != 3 {
		t.Fatalf("groups: %d", len(gs))
	}
	b := TaskStalledBody(gs[0], nil)
	if b["task_id"] != "m_a" || b["task_ids"] != "m_a,m_b" || b["tasks"] != "2" || b["subject"] != "thread:local_s" || b["on_behalf_of"] != "thread:local_t" {
		t.Fatalf("first group: %v", b)
	}
	// 2026-12-05 letter m_01M93YB4E8: the ref read seconds after the alert
	// was empty (state=stalled, the taker woken by it); it names the tasks.
	if b["ref"] != "/api/v1/agentrt/tasks?for=thread:local_s&state=all&task_ids=m_a,m_b" {
		t.Fatalf("ref: %v", b["ref"])
	}
	if gs[1][0].ID != "m_d" || gs[2][0].ID != "m_c" {
		t.Fatalf("group order: %s %s", gs[1][0].ID, gs[2][0].ID)
	}
	if stallStream("thread:local_s", "thread:local_t", *stalled) == stallStream("thread:local_r", "thread:local_t", *stalled) {
		t.Fatalf("two senders share a stream")
	}
}

// Origin: 2026-12-05 10:23 CT, the first stall tick after a workers restart
// ran before the roster's history was read and said a task stalled whose
// seat's present thread was working. A tick waits for the successions; an
// empty set read is ready; no reader at all is ready.
func TestAWatchWaitsForTheRostersHistory(t *testing.T) {
	if _, ok := successorsNow(func() Successors { return nil }); ok {
		t.Fatalf("no history read yet: ready")
	}
	if _, ok := successorsNow(func() Successors { return Successors{} }); !ok {
		t.Fatalf("history read, no successions: not ready")
	}
	if _, ok := successorsNow(nil); !ok {
		t.Fatalf("no reader: not ready")
	}
}

// Origin: 2026-12-05, task m_01M93A5YYV read stalled every quiet spell while
// its taker waited on a natural event it had said it waited on (letter
// m_01M944MGF6). A status letter of the taker about an open task keeps it
// waiting, not stalled, for TaskWaitFor; past that it is stalled again (the
// control), a working taker is still working, and a status of anyone else
// or after delivery does not count.
func TestATakersStatusKeepsItsTaskWaitingNotStalled(t *testing.T) {
	now := time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC)
	ago := func(m int) time.Time { return now.Add(-time.Duration(m) * time.Minute) }
	ls := []taskLetter{
		{id: "m_t", from: "thread:local_s", to: "thread:local_t", at: ago(600), typ: "task", spec: &TaskSpec{Task: "t", Repo: "r", Acceptance: "a"}},
		{id: "m_o", from: "thread:local_s", to: "thread:local_t", at: ago(100), typ: "status", taskID: "m_t"},
		{id: "m_w", from: "thread:local_t", to: "thread:local_s", at: ago(90), typ: "status", taskID: "m_t"},
	}
	tasks := TasksOf(ls, now, nil, nil)
	if len(tasks) != 1 || tasks[0].StatusAt == nil || !tasks[0].StatusAt.Equal(ago(90)) {
		t.Fatalf("the taker's status: %+v", tasks)
	}
	tk := tasks[0]
	tk.State = "claimed"
	quiet := ago(60)
	if s := StallOf(tk, &quiet, now); s.Stalled || !s.Waiting {
		t.Fatalf("a status 90 minutes ago: %+v, want waiting", s)
	}
	recent := ago(5)
	if s := StallOf(tk, &recent, now); !s.Working || s.Waiting {
		t.Fatalf("a sign 5 minutes ago: %+v, want working", s)
	}
	if s := StallOf(tk, &quiet, now.Add(TaskWaitFor)); !s.Stalled || s.Waiting {
		t.Fatalf("a status older than TaskWaitFor: %+v, want stalled", s)
	}
	ls[2].from = "thread:local_x"
	if got := TasksOf(ls, now, nil, nil); got[0].StatusAt != nil {
		t.Fatalf("another thread's status counted: %+v", got[0])
	}
}
