package approvalreadings

import (
	"testing"
	"time"
)

// LAW-1 五 5 (#804): the tier blocks are read from the approval records,
// folded into which wall, which seat, which time; one tier of one action is
// one wall (五 2).
func TestBlocksFoldByWallSeatAndScope(t *testing.T) {
	now := time.Date(2026, 11, 30, 12, 0, 0, 0, time.UTC)
	seats := map[string]string{"local_a": "5-approvals", "local_b": "0-foundation-decouple"}
	facts := []BlockFact{
		{Number: 1, Action: "apply_manifest", Tier: "C", Env: "monitoring", Status: "executed", Requester: "local_a", DecidedBy: "owner", CreatedAt: now.Add(-3 * time.Hour)},
		{Number: 2, Action: "apply_manifest", Tier: "C", Env: "cicd", Status: "executed", Requester: "local_b", CreatedAt: now.Add(-2 * time.Hour)},
		{Number: 3, Action: "apply_manifest", Tier: "C", Env: "monitoring", Status: "rejected", Requester: "local_a", DecidedBy: "local_a", CreatedAt: now.Add(-1 * time.Hour)},
		{Number: 4, Action: "drain_node", Tier: "D", Env: "node", Status: "failed", CreatedAt: now.Add(-1 * time.Hour)},
		{Number: 5, Action: "drain_node", Tier: "D", Env: "node", Status: "executed", Requester: "local_gone", CreatedAt: now.Add(-30 * time.Minute)},
		{Number: 6, Action: "drain_node", Tier: "D", Status: "executed", Requester: "local_a", CreatedAt: now.Add(-48 * time.Hour)}, // before the window
	}
	got := ComputeBlocks(facts, func(r string) string { return seats[r] }, now.Add(-24*time.Hour), now)
	if got.Total != 5 || got.SeatUnmeasured != 2 {
		t.Fatalf("total %d unmeasured %d, want 5 and 2", got.Total, got.SeatUnmeasured)
	}
	want := []struct {
		wall  string
		count int
	}{{"action.apply_manifest", 3}, {"action.drain_node", 2}}
	if len(got.Walls) != len(want) {
		t.Fatalf("walls %+v", got.Walls)
	}
	for i, w := range want {
		if got.Walls[i].Wall != w.wall || got.Walls[i].Count != w.count {
			t.Fatalf("wall %d = %s ×%d, want %s ×%d", i, got.Walls[i].Wall, got.Walls[i].Count, w.wall, w.count)
		}
	}
	apply := got.Walls[0]
	if apply.BySeat["5-approvals"] != 2 || apply.BySeat["0-foundation-decouple"] != 1 || apply.Blocks[0].Card != 3 || apply.Blocks[0].DecidedBy != "local_a" || apply.Blocks[0].Scope != "monitoring" {
		t.Fatalf("apply wall %+v: one tier of one action is one wall, its blocks keep their scope", apply)
	}
	if d := got.Walls[1]; d.BySeat["unmeasured"] != 2 {
		t.Fatalf("drain wall %+v: no requester and an unknown one are unmeasured", d)
	}
	if id := WallID("create_job_from_cronjob", "C"); id != "action.create_job_from_cronjob.c" {
		t.Fatalf("a tier raised by the parameters: %s", id)
	}
}

// The ledger's body as JSON decodes it (numbers as float64), with a fact
// recorded before approval_seen carried a requester.
func TestFactOfBodyReadsTheLedgersApprovalSeen(t *testing.T) {
	f, ok := FactOfBody(map[string]any{"approval": float64(804), "action": "law_amend", "tier": "D", "env": "law", "status": "executed",
		"created_at": "2026-11-30T15:04:55Z", "requester": "local_x", "decided_by": "owner"})
	if !ok || f.Number != 804 || f.Requester != "local_x" || f.DecidedBy != "owner" || f.CreatedAt.IsZero() {
		t.Fatalf("fact = %+v, %v", f, ok)
	}
	if f, ok := FactOfBody(map[string]any{"approval": float64(5), "action": "drain_node", "tier": "D", "created_at": "2026-11-20T00:00:00Z"}); !ok || f.Requester != "" {
		t.Fatalf("old fact = %+v, %v", f, ok)
	}
	if _, ok := FactOfBody(map[string]any{"action": "drain_node", "created_at": "2026-11-20T00:00:00Z"}); ok {
		t.Fatal("accepted a body with no card number")
	}
}
