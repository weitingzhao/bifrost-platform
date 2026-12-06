package evalreadings

import (
	"errors"
	"fmt"
	"testing"
	"time"
)

func conclusionBody(kind, id, verdict, supersedes string) []byte {
	return []byte(fmt.Sprintf(`{"schema":"audit.conclusion/v1","verdict":%q,"subject":{"kind":%q,"id":%q},"supersedes":%q}`, verdict, kind, id, supersedes))
}

// Origin: 2026-12-06, the audit line asked for audit_conclusions for its
// progress page (A1, A3): per subject the newest conclusion, a superseded
// one not counted, by verdict, subject kind and line.
func TestAuditConclusionReadings(t *testing.T) {
	w := Window{From: time.Date(2026, 11, 29, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 6, 6, 0, 0, 0, time.UTC)}
	at := func(d int) time.Time { return w.From.Add(time.Duration(d) * time.Hour) }
	rows := []auditConclusionRow{
		// before the window: not counted, but its subject is not either
		{ID: "a0", At: w.From.Add(-time.Hour), Body: conclusionBody("ledger_item", "8-3-metrics/I1", "达到", "")},
		// I2: 部分 then 达到; the newest stands
		{ID: "a1", At: at(1), Body: conclusionBody("ledger_item", "8-3-metrics/I2", "部分", "")},
		{ID: "a2", At: at(2), Body: conclusionBody("ledger_item", "8-3-metrics/I2", "达到", "")},
		// I3: 没达到, superseded by a3b through the column; a3b is about another subject
		{ID: "a3", At: at(3), Body: conclusionBody("ledger_item", "10-cockpit/I3", "没达到", "")},
		{ID: "a3b", At: at(4), Supersedes: "a3", Body: conclusionBody("standard", "LAW-6/s1", "没核", "")},
		// I4: superseded through the body's supersedes
		{ID: "a4", At: at(5), Body: conclusionBody("ledger_item", "10-cockpit/I4", "部分", "")},
		{ID: "a4b", At: at(6), Body: conclusionBody("ledger_item", "10-cockpit/I5", "部分", "a4")},
		// 2026-12-06 v2: law standards count under their law, alerts under alert.
		{ID: "a7", At: at(7), Body: conclusionBody("law_standard", "LAW-19/s3", "没达到", "")},
		{ID: "a8", At: at(7), Body: conclusionBody("alert", "ApprovalClaimInText", "达到", "")},
		// a plan step is read by the plan, not here
		{ID: "a5", At: at(7), Body: conclusionBody("plan_step", "P1", "达到", "")},
		// not JSON
		{ID: "a6", At: at(8), Body: []byte("audit.conclusion/v1 but not json")},
	}
	var asked []string
	s := ledgerSource{
		auditors: func() []string { return []string{"thread:local_now", "thread:local_before"} },
		auditConclusions: func(who []string, to time.Time) ([]auditConclusionRow, error) {
			asked = who
			if !to.Equal(w.To) {
				t.Fatalf("read to %v, want the window's end", to)
			}
			return rows, nil
		},
	}
	got := s.auditConclusionReadings(w)
	if len(asked) != 2 {
		t.Fatalf("writers asked %v, want both tenures", asked)
	}
	want := map[string]float64{
		"达到|ledger_item|8-3-metrics": 1,
		"部分|ledger_item|10-cockpit":  1,
		"没核|standard|LAW-6":          1,
		"没达到|law_standard|LAW-19":    1,
		"达到|alert|alert":             1,
	}
	if len(got) != len(want) {
		t.Fatalf("got %d rows, want %d: %+v", len(got), len(want), got)
	}
	for _, r := range got {
		k := r.Labels["verdict"] + "|" + r.Labels["subject_kind"] + "|" + r.Labels["line"]
		v, ok := want[k]
		if !ok || r.Value == nil || *r.Value != v || r.Status != StatusOK {
			t.Errorf("row %s = %+v", k, r)
		}
	}
}

// Positive control of TestAuditConclusionReadings: nothing in the window is
// a measured 0; no auditors or a failed read is unmeasured, not 0.
func TestAuditConclusionReadingsEmptyAndUnwired(t *testing.T) {
	w := Window{From: time.Date(2026, 11, 29, 6, 0, 0, 0, time.UTC), To: time.Date(2026, 12, 6, 6, 0, 0, 0, time.UTC)}
	s := ledgerSource{
		auditors:         func() []string { return []string{"thread:local_now"} },
		auditConclusions: func([]string, time.Time) ([]auditConclusionRow, error) { return nil, nil },
	}
	if got := s.auditConclusionReadings(w); len(got) != 1 || got[0].Status != StatusOK || *got[0].Value != 0 {
		t.Fatalf("empty window = %+v, want a measured 0", got)
	}
	for name, src := range map[string]ledgerSource{
		"unwired":   {},
		"no seat":   {auditors: func() []string { return nil }, auditConclusions: s.auditConclusions},
		"read fail": {auditors: s.auditors, auditConclusions: func([]string, time.Time) ([]auditConclusionRow, error) { return nil, errors.New("down") }},
	} {
		if got := src.auditConclusionReadings(w); len(got) != 1 || got[0].Status != StatusUnmeasured {
			t.Errorf("%s = %+v, want unmeasured", name, got)
		}
	}
}
