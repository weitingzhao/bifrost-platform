package evalreadings

import (
	"context"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05, 11-station's ask m_01M949KVC12MW4V4FR7PDE7NM8 for its
// progress page: whether a ledger hint is acted on. A hint adopted by a
// ledger write, one by a commit naming the line's work, one by a commit
// naming another line's work (not adopted), one acted on after 60 minutes
// (not adopted), and a kind first recorded only after the window (no row).
func TestHintAdoptionReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	t0 := day.From.Add(time.Hour)
	hint := func(kind, session string, at time.Time) eventlog.Row {
		return row("guard.hint.recorded", at, map[string]any{"hint": kind, "session": session, "hinted_at": ts(at)})
	}
	write := func(actor, line string, at time.Time, work ...any) eventlog.Row {
		b := map[string]any{"line": line, "id": line + "/I1"}
		if len(work) > 0 {
			b["work"] = work
		}
		return eventlog.Row{Type: ledgerWriteType, Stream: "ledger:" + line, Actor: actor, At: at, Body: b}
	}
	hints := []eventlog.Row{
		hint("ledger-unchanged", "a", t0),                         // ledger write 10 min later
		hint("ledger-unchanged", "b", t0),                         // commit naming its line's work
		hint("ledger-unchanged", "c", t0),                         // commit naming another line's work
		hint("ledger-wait-overdue", "a", t0.Add(2*time.Hour)),     // write 61 minutes later
		hint("ledger-work-unmatched", "b", day.To.Add(time.Hour)), // only after the window
	}
	writes := []eventlog.Row{
		write("thread:a", "1-x", t0.Add(10*time.Minute)),
		write("thread:b", "2-y", t0.Add(-24*time.Hour), "LANE-B"),
		write("thread:c", "3-z", t0.Add(-24*time.Hour), "LANE-C"),
		write("thread:a", "1-x", t0.Add(3*time.Hour+time.Minute)),
	}
	src := ledgerSource{
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			switch typ {
			case "guard.hint.recorded":
				return hints, nil
			case ledgerWriteType:
				return writes, nil
			}
			t.Fatalf("read %s", typ)
			return nil, nil
		},
		agentCommits: func(int) ([]AgentCommit, bool) {
			return []AgentCommit{
				{Repo: "r", SHA: "1", Session: "b", At: t0.Add(30 * time.Minute), Work: []string{"LANE-B"}},
				{Repo: "r", SHA: "2", Session: "c", At: t0.Add(30 * time.Minute), Work: []string{"LANE-B"}},
			}, true
		},
	}
	rs, err := src.hintAdoptionReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]Reading{}
	for _, r := range rs {
		by[r.Labels["hint"]] = r
	}
	if len(by) != 2 {
		t.Fatalf("rows: %+v", rs)
	}
	if r := by["ledger-unchanged"]; r.Status != StatusTooFew || r.Note != "2 of 3 hints adopted within 60 minutes" || r.Samples != 3 || r.Definition.Version != HintAdoptionDefinitionVersion {
		t.Fatalf("unchanged, 2 of 3: %+v", r)
	}
	if r := by["ledger-wait-overdue"]; r.Note != "0 of 1 hints adopted within 60 minutes" || r.Samples != 1 {
		t.Fatalf("overdue, acted on after 60 minutes: %+v", r)
	}

	// 2026-12-10 17:57 CT: after a start the readout waited 20 s here for the agents' commits. They are not waited for:
	// no value while they are not read, and the readout is partial so it is computed again soon.
	src.agentCommits = func(int) ([]AgentCommit, bool) { return nil, false }
	st := &readoutStats{}
	src.ctx = context.WithValue(context.Background(), statsKey{}, st)
	rs, err = src.hintAdoptionReadings(day)
	if err != nil || len(rs) != 1 || rs[0].Value != nil || rs[0].Note != commitsUnread || !st.commitsUnread.Load() {
		t.Fatalf("commits not read: %+v %v, partial %v", rs, err, st.commitsUnread.Load())
	}
}

// A platform where no hook has recorded a ledger hint reads unmeasured.
func TestHintAdoptionUnmeasured(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	rs, err := src.hintAdoptionReadings(day)
	if err != nil || len(rs) != 1 || rs[0].Status != StatusUnmeasured || rs[0].Value != nil {
		t.Fatalf("%+v %v", rs, err)
	}
}

// Origin: 2026-12-07, 11-station's task m_01M992MNCPXQVJC121Y5EEBPQG: the
// station page reads adoption by line, and ledger-round-stranded (sent from
// 12-07) is read like the other ledger hints. Two seated sessions of one
// line share a row, an unseated one reads no_seat, and per kind the rows'
// samples add up to the kind's hints.
func TestHintAdoptionByLine(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	t0 := day.From.Add(time.Hour)
	hint := func(kind, session string) eventlog.Row {
		return row("guard.hint.recorded", t0, map[string]any{"hint": kind, "session": session, "hinted_at": ts(t0)})
	}
	hints := []eventlog.Row{
		hint("ledger-round-stranded", "a"),
		hint("ledger-round-stranded", "b"),
		hint("ledger-round-stranded", "z"),
		hint("ledger-unchanged", "a"),
	}
	writes := []eventlog.Row{{Type: ledgerWriteType, Stream: "ledger:1-x", Actor: "thread:a", At: t0.Add(5 * time.Minute), Body: map[string]any{"line": "1-x", "id": "1-x/R1"}}}
	src := ledgerSource{
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ == ledgerWriteType {
				return writes, nil
			}
			return hints, nil
		},
		domainOf:     func(s string) string { return map[string]string{"a": "metrics", "b": "metrics"}[s] },
		agentCommits: func(int) ([]AgentCommit, bool) { return nil, true },
	}
	rs, err := src.hintAdoptionReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	sum := 0
	for _, r := range rs {
		got[r.Labels["hint"]+"/"+r.Labels["line"]] = r
		if r.Labels["hint"] == "ledger-round-stranded" {
			sum += r.Samples
		}
	}
	if len(rs) != 3 || sum != 3 {
		t.Fatalf("rows: %+v", rs)
	}
	if r := got["ledger-round-stranded/metrics"]; r.Samples != 2 || r.Note != "1 of 2 hints adopted within 60 minutes" || r.Definition.Version != "2" {
		t.Fatalf("metrics: %+v", r)
	}
	if r := got["ledger-round-stranded/no_seat"]; r.Samples != 1 {
		t.Fatalf("no_seat: %+v", r)
	}
	if r := got["ledger-unchanged/metrics"]; r.Samples != 1 || r.Note != "1 of 1 hints adopted within 60 minutes" {
		t.Fatalf("unchanged: %+v", r)
	}
}
