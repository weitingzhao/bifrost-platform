package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-11-21, the first 550 ledger rows were posted from one local log
// in 2 seconds, about 530 with session "-" (preflight's own tests), and a
// replay posts every line again. 2026-11-30 (#804): rows with session "s"
// from the governance gate self-test were counted as refusals.
func TestGuardBlocks(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 24, 12, 0, 0, 0, time.UTC), 1)
	posted := day.To.Add(time.Hour) // posted after the window closed
	b := func(rule, session string, at time.Time) eventlog.Row {
		return row("guard.block.recorded", posted, map[string]any{"rule": rule, "session": session, "host": "mbp", "blocked_at": ts(at)})
	}
	rows := []eventlog.Row{
		b("D10", "s1", day.From.Add(time.Hour)),
		b("nas", "s2", day.From.Add(2*time.Hour)),
		b("nas", "s2", day.From.Add(3*time.Hour)),
		b("nas", "s2", day.From.Add(3*time.Hour)), // the replay posts it again
		b("nas", "-", day.From.Add(3*time.Hour)),
		b("nas", "s", day.From.Add(4*time.Hour)), // gate self-test
		b("D10", "s1", day.From.Add(-time.Hour)),
		row("guard.block.recorded", day.From.Add(time.Hour), map[string]any{"rule": "D10", "session": "s3"}),
	}
	src := ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
		if typ != "guard.block.recorded" {
			t.Fatalf("read %s", typ)
		}
		return rows, nil
	}}
	defer func(v time.Time) { guardBlockedSince = v }(guardBlockedSince)

	guardBlockedSince = time.Time{}
	if r, _ := src.guardBlockReading(day); r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("no refusal times yet must be unmeasured: %+v", r)
	}
	guardBlockedSince = day.From.Add(-24 * time.Hour)
	r, _ := src.guardBlockReading(day)
	if r.Definition.Version != GuardBlocksDefinitionVersion {
		t.Fatalf("own version: %+v", r.Definition)
	}
	if r.Status != StatusOK || *r.Value != 3 || r.Labels["by_rule"] != "D10 1, nas 2" || r.Labels["hosts"] != "mbp" {
		t.Fatalf("three real refusals in the day: %+v", r)
	}
	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	if r, _ := empty.guardBlockReading(day); r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("no refusal is a measured 0: %+v", r)
	}
	guardBlockedSince = day.From.Add(time.Hour)
	if r, _ := src.guardBlockReading(day); r.Status != StatusUnmeasured {
		t.Fatalf("a window starting before the start: %+v", r)
	}
}

// Origin: the audit's spec 2026-12-02 (law brief before and after): guard_blocks had no split by line. A refusal names
// a transcript id; owner_said pairs transcripts with threads, the roster threads with domains. A transcript with no
// pair counts under unknown and the note says how many; a refusal posted twice counts once, as in guard_blocks.
func TestLineGuardBlocks(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 25, 12, 0, 0, 0, time.UTC), 1)
	at := ts(day.From.Add(time.Hour))
	block := func(session, rule string) eventlog.Row {
		return row("guard.block.recorded", day.From.Add(2*time.Hour), map[string]any{"host": "mac", "session": session, "rule": rule, "blocked_at": at})
	}
	src := ledgerSource{
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			return []eventlog.Row{block("tr-plan", "push-main"), block("tr-plan", "push-main"), block("tr-plan", "add-all"), block("tr-stranger", "push-main"), block("-", "push-main")}, nil
		},
		transcripts: func() (map[string]string, error) { return map[string]string{"tr-plan": "local_plan"}, nil },
		domainOf: func(s string) string {
			if s == "local_plan" {
				return "plan"
			}
			return ""
		},
	}
	rs, err := src.lineGuardBlockReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["domain"]] = r
	}
	if r := got["plan"]; r.Value == nil || *r.Value != 2 {
		t.Fatalf("plan: %+v", r)
	}
	if r := got[lineUnknown]; r.Value == nil || *r.Value != 1 || !strings.Contains(r.Note, "1 refusals name a transcript") {
		t.Fatalf("unknown: %+v", r)
	}
	if len(got) != 2 {
		t.Fatalf("domains: %+v", got)
	}
}
