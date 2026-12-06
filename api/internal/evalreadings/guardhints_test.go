package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05, the cockpit line's work order m_01M941N00X (10-cockpit
// S6, S7): the hooks' hints (11-station I52, I56) were counted only on GET
// /bus/guard-hints, which a ledger standard cannot bind. A kind recorded only
// after the window, a repost of the same hint, a self-test session, a hint
// with no hinted_at placed by posting time, and replies from two domains, one
// of them under the ratio's floor.
func TestGuardHintReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1) // 12-05 06:00Z .. 12-06 06:00Z
	h := func(kind, session string, at time.Time) eventlog.Row {
		return row("guard.hint.recorded", day.To.Add(time.Hour), map[string]any{"hint": kind, "session": session, "host": "mbp", "hinted_at": ts(at)})
	}
	in := day.From.Add(time.Hour)
	rows := []eventlog.Row{
		h("ledger-unchanged", "t1", day.From.Add(-48*time.Hour)), // recorded before: a measured 0 today
		h(hintReplyNoBrief, "t1", in),
		h(hintReplyNoBrief, "t1", in), // posted again
		h(hintReplyNoBrief, "t1", in.Add(time.Minute)),
		h(hintReplyBrief, "t1", in.Add(2*time.Minute)),
		h(hintReplyNoBrief, "t2", in.Add(3*time.Minute)),
		h(hintReplyBrief, "t2", in.Add(4*time.Minute)),
		h(hintReplyBrief, "t3", in.Add(5*time.Minute)),
		// 12-06: hooks send local_ thread ids, not transcript ids; all six
		// replies of 12-05 read domain unknown before the readout took them as threads.
		h(hintReplyNoBrief, "local_s", in.Add(6*time.Minute)),
		h(hintReplyNoBrief, "-", in),                     // a self-test
		h("progress-asked", "t1", day.To.Add(time.Hour)), // only after the window
		row("guard.hint.recorded", in, map[string]any{"hint": "ledger-wait-overdue", "session": "t2"}),
	}
	src := ledgerSource{
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ != "guard.hint.recorded" {
				t.Fatalf("read %s", typ)
			}
			return rows, nil
		},
		transcripts: func() (map[string]string, error) {
			return map[string]string{"t1": "thread:a", "t2": "thread:a", "t3": "thread:b"}, nil
		},
		domainOf: func(thread string) string {
			return map[string]string{"a": "ui", "b": "plan", "local_s": "station"}[thread]
		},
	}
	rs, err := src.guardHintReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	hints := map[string]Reading{}
	ratios := map[string]Reading{}
	for _, r := range rs {
		switch r.Name {
		case "guard_hints":
			hints[r.Labels["hint"]] = r
		case "progress_reply_no_brief_ratio":
			ratios[r.Labels["domain"]] = r
		default:
			t.Fatalf("unexpected %s", r.Name)
		}
	}
	want := map[string]float64{"ledger-unchanged": 0, "ledger-wait-overdue": 1, hintReplyNoBrief: 4, hintReplyBrief: 3}
	if len(hints) != len(want) {
		t.Fatalf("kinds: %v", hints)
	}
	for k, v := range want {
		if r := hints[k]; r.Status != StatusOK || *r.Value != v || r.Definition.Version != GuardHintsDefinitionVersion {
			t.Fatalf("%s: %+v", k, r)
		}
	}
	if _, ok := hints["progress-asked"]; ok {
		t.Fatal("a kind first recorded after the window has no row")
	}
	if r := ratios[""]; r.Status != StatusOK || r.Note != "4 of 7 replies named no #brief address" || r.Samples != 7 {
		t.Fatalf("in all, 4 of 7: %+v", r)
	}
	if r := ratios["station"]; r.Samples != 1 {
		t.Fatalf("a local_ session is its own thread: %+v", r)
	}
	if r := ratios["ui"]; r.Status != StatusOK || *r.Value != 0.6 {
		t.Fatalf("ui, 3 of 5: %+v", r)
	}
	if r := ratios["plan"]; r.Status != StatusTooFew || r.Value != nil {
		t.Fatalf("plan, 1 reply is too few: %+v", r)
	}

	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, _ = empty.guardHintReadings(day)
	if len(rs) != 2 || rs[0].Status != StatusUnmeasured || rs[1].Status != StatusUnmeasured {
		t.Fatalf("no hint ever: unmeasured, not 0: %+v", rs)
	}
}
