package ledger

import (
	"testing"
	"time"
)

// 10-cockpit/R2 12-05: S9 and S10 were accepted once and have no reading to
// bind; the round read them unmeasured for ever. A standard with no reading
// reads the audit's conclusion on it; the line does not mark its own met.
func TestStandardWithoutReadingReadsTheAudit(t *testing.T) {
	at := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/S1": {Entry: Entry{ID: "l/S1", Line: "l", Kind: KindStandard, Title: "accepted once"}},
		"l/S2": {Entry: Entry{ID: "l/S2", Line: "l", Kind: KindStandard, Title: "partly"}},
		"l/S3": {Entry: Entry{ID: "l/S3", Line: "l", Kind: KindStandard, Title: "never audited"}},
		"l/S4": {Entry: Entry{ID: "l/S4", Line: "l", Kind: KindStandard, Title: "bound", Reading: &ReadingRef{Source: "evaluation", Name: "x", Target: 1}}},
	}
	rs := []RoundView{{ID: "l/R1", Standards: []string{"l/S1", "l/S2", "l/S3", "l/S4"}}}
	audits := map[string]Verdict{"l/S1": {Verdict: auditReached, At: at, Ref: "sha256:a"}, "l/S2": {Verdict: auditPartly, At: at}, "l/S4": {Verdict: auditMissed, At: at}}
	asked := map[string]bool{}
	roundStandards(rs, latest, nil, nil, func(string, *ReadingRef) *ReadingView {
		return &ReadingView{Status: StateOK, Reason: "1, target 1"}
	}, func(id string) (Verdict, bool) {
		asked[id] = true
		v, ok := audits[id]
		return v, ok
	})
	got := map[string]RoundStandard{}
	for _, s := range rs[0].StandardStates {
		got[s.ID] = s
	}
	if s := got["l/S1"]; s.Status != StateOK || s.Audited == nil || s.Audited.Ref != "sha256:a" {
		t.Fatalf("达到: %+v", s)
	}
	if s := got["l/S2"]; s.Status != StateWarn {
		t.Fatalf("部分: %+v", s)
	}
	if s := got["l/S3"]; s.Status != StateUnknown || s.Audited != nil {
		t.Fatalf("no conclusion: %+v", s)
	}
	// Control: a bound reading decides; the audit is not asked.
	if s := got["l/S4"]; s.Status != StateOK || s.Audited != nil || asked["l/S4"] {
		t.Fatalf("bound reading: %+v asked=%v", s, asked["l/S4"])
	}
}
