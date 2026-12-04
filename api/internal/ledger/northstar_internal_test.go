package ledger

import (
	"context"
	"net/http/httptest"
	"testing"
	"time"
)

// Origin: 2026-12-04, ISSUE-126: the end goal and the ladder toward it were
// only in a hand-kept dashboard, so Ops could not show which rung is reached
// and what the next breakthrough is. The file parses into five rungs in
// order; a rung is reached only by the audit's 达到 on north-star/<id>, so
// with R1 audited the next breakthrough is R2; a linked item feeds R2's
// rollup and leaves it pending, and a rung with nothing linked is unmeasured.
func TestNorthStarNextBreakthrough(t *testing.T) {
	ns, err := loadNorthStar()
	if err != nil || ns.Statement == "" || len(ns.Rungs) != 5 || ns.Rungs[0].ID != "R1" || ns.Rungs[4].ID != "R5" {
		t.Fatalf("north star file = %+v, %v; want a statement and rungs R1..R5", ns, err)
	}
	at := time.Date(2026, 12, 4, 0, 0, 0, 0, time.UTC)
	ns.Rungs[1].Items = []string{"5-approvals/I1"}
	latest := map[string]Version{"5-approvals/I1": {Entry: Entry{ID: "5-approvals/I1", Line: "5-approvals", Kind: KindItem, Title: "x", Work: []string{"w"}}, At: at}}
	commits := []Commit{{Repo: "bifrost-platform", SHA: "a", At: at, Work: []string{"w"}, Landed: true}}
	rt := Routes{Evidence: Evidence{Audit: func(ctx context.Context, item string) (Verdict, bool, error) {
		if item == "north-star/R1" {
			return Verdict{Verdict: auditReached, At: at, Ref: "art"}, true, nil
		}
		return Verdict{}, false, nil
	}}}
	v := rt.northStar(httptest.NewRequest("GET", "/ledger/north-star", nil), ns, latest, commits)
	if v.Next != "R2" {
		t.Fatalf("next = %q, want R2 (R1 audited 达到)", v.Next)
	}
	if v.Rungs[0].State.Status != StateOK || v.Rungs[1].State.Status != StatePending || v.Rungs[2].State.Status != StateUnknown {
		t.Fatalf("states = %s %s %s, want ok pending unknown", v.Rungs[0].State.Status, v.Rungs[1].State.Status, v.Rungs[2].State.Status)
	}
	if r := v.Rungs[1].Rollup; r.ItemsOpen != 1 || r.CommitsTotal != 1 || len(v.Rungs[1].Linked) != 1 {
		t.Fatalf("R2 rollup = %+v linked %d, want one open item with one commit", r, len(v.Rungs[1].Linked))
	}
}
