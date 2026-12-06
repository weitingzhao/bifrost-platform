package evalreadings

import (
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
		agentCommits: func(int) []AgentCommit {
			return []AgentCommit{
				{Repo: "r", SHA: "1", Session: "b", At: t0.Add(30 * time.Minute), Work: []string{"LANE-B"}},
				{Repo: "r", SHA: "2", Session: "c", At: t0.Add(30 * time.Minute), Work: []string{"LANE-B"}},
			}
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
