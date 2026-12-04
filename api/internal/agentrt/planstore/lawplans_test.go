package planstore_test

import (
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
)

// 2026-11-30, the plan tree's handover to the approvals line: legislation's
// register reads a law's plan item through LawPlans instead of the plan's
// tables. A recorded law's item comes back by its card id with its steps in
// order and the latest conclusion on a step; a card that made no item is
// absent.
func TestLawPlansReadsALawsItemAndItsConclusions(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	card := planstore.LawItem{ApprovalID: "appr_00000000000000c1", Number: 401, Op: "add", Text: "a law", Enforced: true,
		Standards: []planstore.LawStandard{{ID: "s1", Standard: "first", Measure: "count"}, {ID: "s2", Standard: "second", Measure: "count"}}}
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:appr_00000000000000c1", Type: "approval.card.executed", Actor: "controller",
			Body: map[string]any{"id": "appr_00000000000000c1", "card": "#401", "subject": "#401", "key": "#401", "number": 401, "action": "law_amend",
				"status": "executed", "ref": "/api/v1/approvals/appr_00000000000000c1", "change": "executed"}})
		return err
	}))
	_, err := planstore.RecordLaws(ctx, w.rt, []planstore.LawItem{card})
	ok(t, err)

	plans, err := planstore.LawPlans(ctx, w.rt, []string{"appr_00000000000000c1", "appr_00000000000000c9", ""})
	ok(t, err)
	p, found := plans["appr_00000000000000c1"]
	if !found || p.Item == "" || len(p.Steps) != 2 || len(plans) != 1 {
		t.Fatalf("plans = %+v", plans)
	}
	if p.Steps[0].Grade != "" {
		t.Fatalf("a step nobody judged has grade %q", p.Steps[0].Grade)
	}
	// Origin: 2026-12-04, audit m_01M8ZW85FVWSK3TYAC7C94D1XK: any thread
	// with propose could grade a step by a note. Another thread's
	// conclusion stays a note and grades nothing; the audit's grades.
	planstore.SetAuditors(func() []string { return []string{"local_audit"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	other := actor.Writer{Actor: "thread:night", Token: "fixture-operator-1"}
	_, err = planstore.PostPlanNote(ctx, w.rt, other, "k-law-s1-other", p.Steps[0].Node, "结论 s1：达到｜标准版本 appr_00000000000000c1")
	ok(t, err)
	plans, err = planstore.LawPlans(ctx, w.rt, []string{"appr_00000000000000c1"})
	ok(t, err)
	if g := plans["appr_00000000000000c1"].Steps[0].Grade; g != "" {
		t.Fatalf("a non-audit thread's conclusion graded the step %q", g)
	}
	thread := actor.Writer{Actor: "thread:local_audit", Token: "fixture-operator-1"}
	_, err = planstore.PostPlanNote(ctx, w.rt, thread, "k-law-s1", p.Steps[0].Node, "结论 s1：达到｜标准版本 appr_00000000000000c1")
	ok(t, err)
	plans, err = planstore.LawPlans(ctx, w.rt, []string{"appr_00000000000000c1"})
	ok(t, err)
	if got := plans["appr_00000000000000c1"].Steps[0]; got.Grade != "达到" || got.Version != "appr_00000000000000c1" {
		t.Fatalf("judged step = %+v", got)
	}
}
