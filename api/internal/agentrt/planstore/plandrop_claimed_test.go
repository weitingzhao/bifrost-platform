package planstore_test

import (
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
)

// Origin 2026-12-04: LAW-18 一 moves line plans to the ledgers, and the audit
// counted 16 plan steps already claimed by ledger items (CI, metrics,
// cockpit) that could only end by a drop_step card to the Owner
// (legislation, m_01M91X3FK7E808VHXDWMAX6GCA). A step a ledger item names in
// its refs is dropped at once within the standing authorization. Positive
// control: a step no item names still goes to a card (TestPlanChangeDropAndMarks).
func TestADropOfAStepALedgerItemClaimsLandsAtOnce(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	// The ledger item as its event: the ledger's own stream and body.
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "ledger:10-cockpit", Type: "ledger_entry_written", Actor: "controller",
			Body: map[string]any{"id": "10-cockpit/I1", "line": "10-cockpit", "kind": "item", "title": "moved from the plan", "version": 1, "refs": []any{s2}}})
		return err
	}))
	a := &asker{}
	out, err := planstore.ProposePlanChange(ctx, w.rt, wr("thread:s1"), "k1", root, "moved to 10-cockpit/I1", []planstore.PlanChange{{Op: "drop_step", Node: s2}}, a.ask)
	ok(t, err)
	if out["decision"] != "applied" {
		t.Fatalf("claimed step drop: %v, want applied at once", out)
	}
	var state string
	ok(t, w.rt.QueryRow(ctx, `SELECT state FROM agentrt.plan_node WHERE plan_node_id = $1`, s2).Scan(&state))
	if state != "dropped" {
		t.Fatalf("state %s", state)
	}
	// 2026-12-04: the metrics line named its steps in a decided entry
	// (8-3-metrics/D4, weighed and not done) and its drops went to the Owner
	// as question Q295. A decided entry claims a step as an item does.
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "ledger:8-3-metrics", Type: "ledger_entry_written", Actor: "controller",
			Body: map[string]any{"id": "8-3-metrics/D4", "line": "8-3-metrics", "kind": "decided", "title": "not done", "version": 1, "refs": []any{s1}}})
		return err
	}))
	out, err = planstore.ProposePlanChange(ctx, w.rt, wr("thread:s1"), "k3", root, "weighed in 8-3-metrics/D4", []planstore.PlanChange{{Op: "drop_step", Node: s1}}, a.ask)
	ok(t, err)
	if out["decision"] != "applied" {
		t.Fatalf("step a decided entry claims: %v, want applied at once", out)
	}
	out, err = planstore.ProposePlanChange(ctx, w.rt, wr("thread:s1"), "k2", root, "x", []planstore.PlanChange{{Op: "drop_step", Node: s3}}, a.ask)
	ok(t, err)
	if out["decision"] != "" || out["question_id"] == nil {
		t.Fatalf("unclaimed step drop: %v, want a card", out)
	}
}
