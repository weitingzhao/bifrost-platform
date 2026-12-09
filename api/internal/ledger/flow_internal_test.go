package ledger

import (
	"testing"
	"time"
)

// Origin: task m_01M9EH7FTN88EAQK22Z6NGT3PW (8-4-cadence, 2026-12-09): the
// plan page worked out on its own whether an item moves, what holds it and
// what to push; the line's page says it.
func TestFlowOfOpenItems(t *testing.T) {
	now := time.Date(2026, 12, 9, 23, 0, 0, 0, time.UTC)
	ago := func(d time.Duration) time.Time { return now.Add(-d) }
	until := func(d time.Duration) *time.Time { u := now.Add(d); return &u }
	pending := func(at time.Time) State {
		mine := []Commit{{Repo: "r", SHA: "abc", At: at, Landed: true, Session: "local_x"}}
		return State{Status: StatePending, mine: mine, Delivery: &Delivery{Stages: stagesOf(mine)}}
	}
	live := func(at time.Time) State {
		mine := []Commit{{Repo: "r", SHA: "abc", At: at, Landed: true, ProdAt: at, Session: "local_x"}}
		return State{Status: StatePending, mine: mine, Delivery: &Delivery{Stages: stagesOf(mine)}}
	}
	work := []string{"W"}
	latest := map[string]Version{"5-approvals/I1": {Entry: Entry{Line: "5-approvals"}}, "8-4-cadence/I1": {Entry: Entry{Line: "8-4-cadence"}}}
	for _, tc := range []struct {
		name                  string
		iv                    ItemView
		kind, who, held, push string
	}{
		{"a commit ten minutes old", ItemView{Work: work, State: pending(ago(10 * time.Minute))}, FlowDoing, "local_x", "", ""},
		{"on main two hours", ItemView{Work: work, State: pending(ago(2 * time.Hour))}, FlowWaiting, "", "", ""},
		{"on main two days", ItemView{Work: work, State: pending(ago(48 * time.Hour))}, FlowWaiting, "", "", "stuck"},
		{"all live, more to come, quiet", ItemView{Work: work, State: live(ago(2 * time.Hour))}, FlowIdle, "local_x", HeldNobody, "idle"},
		{"no commit yet", ItemView{Work: work, State: State{Status: StateUnknown}}, FlowNotStarted, "", HeldNobody, ""},
		{"no Work id", ItemView{State: State{Status: StateUnknown}}, FlowNotStarted, "", HeldUnmeasured, ""},
		{"waits on another line, due in an hour", ItemView{Work: work, Wait: &Wait{What: "8-4-cadence to accept", Since: ago(time.Hour)},
			State: State{Status: StateBoundary, Until: until(time.Hour)}}, FlowWaiting, "8-4-cadence", HeldLine, "due"},
		{"waits on a word that is no line", ItemView{Work: work, Wait: &Wait{What: "the 5-approvals page and 7-day reading", Since: ago(time.Hour)},
			State: State{Status: StateBoundary, Until: until(72 * time.Hour)}}, FlowWaiting, "", "", ""},
		{"its wait ran out", ItemView{Work: work, State: State{Status: StateWarn, Until: until(-time.Hour)}}, FlowIdle, "", HeldNobody, "idle"},
		{"waits on words alone", ItemView{ID: "5-approvals/I9", Work: work, WaitingOn: "someone", State: State{Status: StateBoundary}}, FlowWaiting, "", "", "unowned"},
		{"in a cycle", ItemView{ID: "5-approvals/I8", Work: work, WaitingOn: "I7", State: State{Status: StateBoundary}}, FlowWaiting, "", "", "cycle"},
	} {
		tc.iv.Kind = KindItem
		d := LineDetail{ID: "5-approvals", Items: []ItemView{tc.iv, {Kind: KindNote}, {Kind: KindItem, State: State{Unread: true}}}}
		setFlows(&d, latest, Structure{WaitCycles: [][]string{{"5-approvals/I7", "5-approvals/I8"}}, WaitsUnowned: StructureCount{IDs: []string{"5-approvals/I8", "5-approvals/I9"}}}, nil, now)
		if d.Items[1].Flow != nil || d.Items[2].Flow != nil {
			t.Fatalf("%s: a note or an unread item has a flow", tc.name)
		}
		f := d.Items[0].Flow
		if f == nil || f.Kind != tc.kind || f.Who != tc.who || f.Held != tc.held || f.Push != tc.push {
			t.Errorf("%s: %+v, want %s who %q held %q push %q", tc.name, f, tc.kind, tc.who, tc.held, tc.push)
		}
	}
}

// The same task: an item whose task letter another session has not
// delivered, or whose delivery waits on a verdict, waits; a letter the
// line's own thread is to deliver does not.
func TestFlowReadsTaskLetters(t *testing.T) {
	now := time.Date(2026, 12, 9, 23, 0, 0, 0, time.UTC)
	old, fresh := now.Add(-3*time.Hour), now.Add(-5*time.Minute)
	open := TaskLetter{ID: "m_1", From: "thread:me", To: "thread:other", Work: "W", At: old, Open: true}
	mine, read, judge, other := open, open, open, open
	mine.Own = true
	read.ReadAt = &fresh
	judge.Open, judge.ReadAt, judge.DeliveredAt = false, &old, &old
	done := judge
	done.Judged = true
	other.Work = "X"
	for _, tc := range []struct {
		name      string
		l         TaskLetter
		kind, who string
	}{
		{"unread by another", open, FlowWaiting, "other"},
		{"the line's own to deliver", mine, FlowNotStarted, ""},
		{"read five minutes ago", read, FlowDoing, "other"},
		{"delivered, no verdict", judge, FlowWaiting, "me"},
		{"judged", done, FlowNotStarted, "other"},
		{"another Work id", other, FlowNotStarted, ""},
	} {
		f := flowOf(ItemView{Work: []string{"W"}, State: State{Status: StateUnknown}}, "5-approvals", nil, []TaskLetter{tc.l}, now)
		if f.Kind != tc.kind || f.Who != tc.who {
			t.Errorf("%s: %+v, want %s who %q", tc.name, f, tc.kind, tc.who)
		}
	}
}

// The percent's denominator is served (same task), unread items or not.
func TestRollupServesItsDenominator(t *testing.T) {
	r := newRollup()
	r.ItemsDone, r.ItemsOpen, r.ItemsNotStarted, r.ItemsUnknown, r.ItemsTotal = 4, 2, 2, 5, 11
	r.finish()
	if r.ItemsCounted != 8 || r.PercentDone == nil || *r.PercentDone != 50 {
		t.Fatalf("counted %d percent %v, want 8 and 50", r.ItemsCounted, r.PercentDone)
	}
}
