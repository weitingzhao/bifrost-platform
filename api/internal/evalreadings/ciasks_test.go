package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-09, the CI brief line (m_01M9DZVTYX): its S1 and S3 were
// judged by hand. Asking again counts within 15 minutes in one session, over
// midnight too; another session's question, or one 16 minutes on, does not;
// with nothing recorded yet both read unmeasured, not 0.
func TestCIAskReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 10, 12, 0, 0, 0, time.UTC), 1)
	h := func(kind, session string, at time.Time) eventlog.Row {
		return row("guard.hint.recorded", at, map[string]any{"hint": kind, "session": session, "host": "mbp", "hinted_at": ts(at)})
	}
	read := func(rows []eventlog.Row) map[string]Reading {
		t.Helper()
		rs, err := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}.ciAskReadings(day)
		if err != nil || len(rs) != 2 {
			t.Fatalf("%v %+v", err, rs)
		}
		return map[string]Reading{rs[0].Name: rs[0], rs[1].Name: rs[1]}
	}
	noon := day.From.Add(12 * time.Hour)
	rows := []eventlog.Row{
		h(hintCIAsked, "a", day.From.Add(-5*time.Minute)), // before midnight: not counted itself
		h(hintCIAsked, "a", day.From.Add(5*time.Minute)),  // again
		h(hintCIAsked, "a", noon.Add(31*time.Minute)),     // 16 minutes after the next row
		h(hintCIAsked, "a", noon.Add(15*time.Minute)),     // again, 15 minutes after noon's
		h(hintCIAsked, "a", noon),
		h(hintCIAsked, "b", noon.Add(time.Minute)), // another session
		h(hintCIReplyNoBrief, "a", day.From.Add(-5*time.Minute)),
	}
	got := read(rows)
	if r := got["ci_reask_15m"]; r.Status != StatusOK || *r.Value != 2 || r.Samples != 5 {
		t.Fatalf("reask: %+v", r)
	}
	if r := got["ci_reply_no_brief_ratio"]; r.Status == StatusOK || r.Samples != 0 || r.Value != nil {
		t.Fatalf("no reply in the window: %+v", r)
	}
	for i := 0; i < 5; i++ {
		kind := hintCIReplyBrief
		if i < 2 {
			kind = hintCIReplyNoBrief
		}
		rows = append(rows, h(kind, "a", noon.Add(time.Duration(i)*time.Hour)))
	}
	if r := read(rows)["ci_reply_no_brief_ratio"]; r.Status != StatusOK || *r.Value != 0.4 {
		t.Fatalf("2 of 5: %+v", r)
	}
	if r := read(rows[5:6])["ci_reask_15m"]; r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("asked once, a measured 0: %+v", r)
	}
	for name, r := range read(nil) {
		if r.Status != StatusUnmeasured || r.Value != nil {
			t.Fatalf("%s: %+v", name, r)
		}
	}
}
