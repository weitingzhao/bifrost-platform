package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-04, the audit's north-star R1 conclusion: the Owner's work
// was read only from cards and platform questions (owner_actions); what he
// types into the threads had no reading. A message with a thread, one paired
// through its transcript, one with neither (unknown), one posted twice, one
// said before the window and one from codex.
func TestOwnerThreadMessages(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	said := func(id, thread, transcript, harness string, at time.Time) eventlog.Row {
		b := map[string]any{"message_id": id, "transcript": transcript, "said_at": ts(at), "text": "x"}
		if thread != "" {
			b["thread"] = thread
		}
		if harness != "" {
			b["harness"] = harness
		}
		return row("owner_said", at.Add(time.Minute), b)
	}
	in1 := day.From.Add(time.Hour)
	src := ledgerSource{
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ != "owner_said" {
				t.Fatalf("type %q", typ)
			}
			return []eventlog.Row{
				said("m1", "local_plan", "tr1", "", in1), said("m1", "local_plan", "tr1", "", in1),
				said("m2", "", "tr-plan", "", in1), said("m3", "", "tr-none", "codex", in1),
				said("m4", "local_plan", "tr1", "", day.From.Add(-time.Hour)),
			}, nil
		},
		transcripts: func() (map[string]string, error) { return map[string]string{"tr-plan": "local_plan"}, nil },
		domainOf: func(s string) string {
			if s == "local_plan" {
				return "plan"
			}
			return ""
		},
	}
	rs, err := src.ownerThreadReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Labels["domain"]] = r
	}
	if r := got["plan"]; r.Status != StatusOK || *r.Value != 2 {
		t.Fatalf("plan: %+v", r)
	}
	if r := got[lineUnknown]; *r.Value != 1 || !strings.Contains(r.Note, "1 name no thread") || !strings.Contains(r.Note, "codex 1") {
		t.Fatalf("unknown: %+v", r)
	}
	if len(got) != 2 || got["plan"].Definition.Code != "api/internal/evalreadings/ownersaid.go" {
		t.Fatalf("domains: %+v", got)
	}

	early := ClosedWindow(ownerSaidSince, 1)
	if rs, _ := src.ownerThreadReadings(early); rs[0].Status != StatusUnmeasured {
		t.Fatalf("before owner_said was recorded: %+v", rs[0])
	}
	empty := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil }}
	if rs, _ := empty.ownerThreadReadings(day); rs[0].Value == nil || *rs[0].Value != 0 {
		t.Fatalf("no message: measured 0, got %+v", rs[0])
	}
}
