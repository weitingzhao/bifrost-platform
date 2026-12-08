package ledger

import (
	"context"
	"testing"
	"time"
)

// Origin: 8-4-cadence/I12 (task from 8-4-cadence, 2026-12-07): the Board's
// Met column reads the audit's conclusion on a goal, and a goal's state
// served none (12-audit judged 10-cockpit/G2 部分, sha256:dc6abc24…).
// Control: a goal the audit never judged serves no audit evidence.
func TestAGoalServesTheAuditsConclusionOnIt(t *testing.T) {
	at := time.Date(2026, 12, 7, 21, 0, 0, 0, time.UTC)
	latest := map[string]Version{
		"l/G1": {Entry: Entry{ID: "l/G1", Line: "l", Kind: KindGoal, Title: "judged"}, At: at},
		"l/G2": {Entry: Entry{ID: "l/G2", Line: "l", Kind: KindGoal, Title: "not judged"}, At: at},
	}
	rt := Routes{Evidence: Evidence{Audit: func(_ context.Context, id string) (Verdict, bool, error) {
		if id == "l/G1" {
			return Verdict{Verdict: "部分", At: at, Ref: "sha256:dc6abc24"}, true, nil
		}
		return Verdict{}, false, nil
	}}}
	d := rt.detail(context.Background(), "l", latest, nil, nil)
	got := map[string]State{}
	for _, g := range d.Goals {
		got[g.ID] = g.State
	}
	g1 := got["l/G1"]
	if g1.Status != StateInfo || len(g1.Evidence) != 1 || g1.Evidence[0].Kind != "audit" || g1.Evidence[0].Note != "部分" || g1.Evidence[0].Ref != "sha256:dc6abc24" || !g1.Evidence[0].At.Equal(at) {
		t.Fatalf("G1 state = %+v", g1)
	}
	if g2 := got["l/G2"]; g2.Status != StateInfo || len(g2.Evidence) != 0 {
		t.Fatalf("G2 state = %+v", g2)
	}
}
