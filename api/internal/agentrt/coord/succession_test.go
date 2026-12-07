package coord

import (
	"reflect"
	"testing"
	"time"
)

// Origin: task m_01M92N7S937BYQA8BFS4WAXH5P, 2026-12-05: after a change of
// account the roster moved every seat to a new session, and letters to the
// old threads and tasks they sent stayed there. The successions are read
// from the roster's versions: a thread a seat left goes on to the thread
// that sits it now, unless it still sits something or its seats split.
func TestSuccessionFollowsASeatToItsPresentThread(t *testing.T) {
	const a, a2, b, c, d, e, f = "thread:local_a", "thread:local_a2", "thread:local_b", "thread:local_c", "thread:local_d", "thread:local_e", "thread:local_f"
	history := []RosterAt{
		{"station": a, "plan": c, "audit": d, "ui": e},
		{"station": a2, "plan": c, "audit": d, "ui": e, "ci": e},
		{"station": b, "plan": c, "audit": d, "ui": f, "ci": c},
	}
	now := RosterAt{"station": b, "plan": c, "audit": b, "ui": f, "ci": c}
	sitting := map[string]bool{b: true, c: true, f: true}
	got := Succession(history, now, sitting)
	// a and a2 sat station, now b's; d sat audit, now b's; e's two seats
	// went to f and c, so e keeps its address; c and b still sit.
	want := Successors{a: b, a2: b, d: b}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("Succession = %v, want %v", got, want)
	}
	if got.Of(a) != b || got.Of(e) != e || got.Of(b) != b {
		t.Fatalf("Of: %s %s %s", got.Of(a), got.Of(e), got.Of(b))
	}
	if p := got.Predecessors(b); !reflect.DeepEqual(p, []string{a, a2, d}) {
		t.Fatalf("Predecessors(b) = %v", p)
	}
	if !got.Same(a, b) || !got.Same(a, a2) || got.Same(e, f) {
		t.Fatalf("Same")
	}
	// A thread that sits again is no one's predecessor.
	if s := Succession(history, now, map[string]bool{a: true}); s[a] != "" {
		t.Fatalf("a sitting thread was forwarded: %v", s)
	}
}

// Origin: as above, m_01M92BZ9MW stood delivered: the thread that sent it had
// left its seat and the present thread's verdict did not count. A seat's
// present thread delivers and gives verdicts for the thread it succeeded;
// with no succession the old rule stands (TestTaskStatesAreReadFromTheLettersAboutThem
// is the control).
func TestASeatsPresentThreadAnswersForItsTasks(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 8, 0, 0, 0, time.UTC)
	spec := &TaskSpec{Task: "t", Repo: "bifrost-platform", Acceptance: "go test ./..."}
	const oldSender, newSender, oldTaker, newTaker = "thread:local_s1", "thread:local_s2", "thread:local_t1", "thread:local_t2"
	ls := []taskLetter{
		{id: "m_1", from: oldSender, to: oldTaker, at: t0, typ: "task", spec: spec},
		{id: "m_2", from: newTaker, to: oldSender, at: t0.Add(time.Minute), typ: "deliver", taskID: "m_1"},
		{id: "m_3", from: newSender, to: newTaker, at: t0.Add(2 * time.Minute), typ: "note", taskID: "m_1", verdict: "accepted"},
	}
	succ := Successors{oldSender: newSender, oldTaker: newTaker}
	if got := TasksOf(ls, t0.Add(time.Hour), succ, nil)[0]; got.State != "accepted" || got.Delivery != "m_2" {
		t.Fatalf("with the successions: %+v", got)
	}
	if got := TasksOf(ls, t0.Add(time.Hour), nil, nil)[0]; got.State != "queued" {
		t.Fatalf("without: %+v", got)
	}
}

// Origin: 2026-12-04, a Codex run asked the work desk (a script mailbox)
// where precheck.py was; the desk reads orders, not asks, and the ask rang
// the coordinator four hours later. An ask to a script mailbox goes to the
// seat it works for; an order (handover) stays with the desk; mail to a
// thread a seat left goes on (the control).
func TestALetterIsForwardedWhereItWillBeRead(t *testing.T) {
	const desk, station, old, cur = "thread:local_desk", "thread:local_station", "thread:local_old", "thread:local_cur"
	r := Roster{DeskOwners: map[string]string{desk: station}, Successors: Successors{old: cur}}
	for _, c := range []struct{ to, kind, want, from string }{
		{desk, "ask", station, desk},
		{desk, "handover", desk, ""},
		{old, "note", cur, old},
		{station, "ask", station, ""},
	} {
		if got, from := r.Forward(c.to, c.kind); got != c.want || from != c.from {
			t.Errorf("Forward(%s, %s) = %s, %s; want %s, %s", c.to, c.kind, got, from, c.want, c.from)
		}
	}
}
