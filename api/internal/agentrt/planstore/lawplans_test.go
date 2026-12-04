package planstore_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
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
	// Origin: 2026-12-04, audit m_01M8ZW85FVWSK3TYAC7C94D1XK and
	// m_01M8ZW9EP9RF576Y4G3615D9B8: a step's grade is the audit's newest
	// verify conclusion, with who and when; a note's 「结论」 line or another
	// thread's verify grades nothing; with no verify the legacy record from
	// a note before 12-02 is read and marked legacy.
	planstore.SetAuditors(func() []string { return []string{"local_audit"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	conclude := func(by, kind, id, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": kind, "id": id}, "verdict": verdict})
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, by, "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond) // created_at orders the conclusions
	}
	audit := actor.Writer{Actor: "thread:local_audit", Token: "fixture-operator-1"}
	_, err = planstore.PostPlanNote(ctx, w.rt, audit, "k-law-s1", p.Steps[0].Node, "结论 s1：达到｜标准版本 appr_00000000000000c1")
	ok(t, err)
	night := actor.Writer{Actor: "thread:night", Token: "fixture-operator-1"}
	_, err = planstore.PostPlanNote(ctx, w.rt, night, "k-law-s1-night", p.Steps[1].Node, "a note")
	ok(t, err)
	conclude("thread:night", planstore.AuditSubjectKind, p.Steps[0].Node, "达到")
	read := func(id string) planstore.LawPlan {
		t.Helper()
		plans, err := planstore.LawPlans(ctx, w.rt, []string{id})
		ok(t, err)
		return plans[id]
	}
	if g := read("appr_00000000000000c1").Steps[0]; g.Grade != "" || g.GradeFrom != "" {
		t.Fatalf("a note or a non-audit verify graded the step: %+v", g)
	}
	conclude("thread:local_audit", planstore.AuditSubjectKind, p.Steps[0].Node, "部分")
	got := read("appr_00000000000000c1").Steps[0]
	if got.Grade != "部分" || got.GradeFrom != planstore.GradeFromVerify || got.GradeBy != "thread:local_audit" || got.GradeAt.IsZero() || got.GradeRef == "" {
		t.Fatalf("verified step = %+v", got)
	}

	// The legacy fallback: a plan_step_judged a note recorded before 12-02.
	var note int64
	var stream string
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT event_id, event_stream_id FROM agentrt.event WHERE event_type = 'note' AND plan_node_id = $1`, p.Steps[0].Node).Scan(&note, &stream)
	}))
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: planstore.TypeStepJudged, Actor: "controller",
			PlanNode: p.Steps[1].Node, Cause: note, Body: map[string]any{"step": p.Steps[1].Node, "standard": "s2", "grade": "达到", "version": "appr_00000000000000c1", "note_event_id": note}})
		return err
	}))
	if g := read("appr_00000000000000c1").Steps[1]; g.Grade != "达到" || g.GradeFrom != planstore.GradeFromLegacy || g.Version != "appr_00000000000000c1" || g.GradeAt.IsZero() {
		t.Fatalf("legacy step = %+v", g)
	}

	// A law with a number: the audit's law_standard conclusion grades its
	// standard's step when it is the newest.
	numbered := planstore.LawItem{ApprovalID: "appr_00000000000000c2", Number: 402, Op: "amend", Law: "LAW-9", Text: "a law", Enforced: true,
		Standards: []planstore.LawStandard{{ID: "s1", Standard: "first", Measure: "count"}}}
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:appr_00000000000000c2", Type: "approval.card.executed", Actor: "controller",
			Body: map[string]any{"id": "appr_00000000000000c2", "card": "#402", "subject": "#402", "key": "#402", "number": 402, "action": "law_amend",
				"status": "executed", "ref": "/api/v1/approvals/appr_00000000000000c2", "change": "executed"}})
		return err
	}))
	_, err = planstore.RecordLaws(ctx, w.rt, []planstore.LawItem{numbered})
	ok(t, err)
	np := read("appr_00000000000000c2")
	if len(np.Steps) != 1 {
		t.Fatalf("numbered law plan = %+v", np)
	}
	conclude("thread:local_audit", planstore.AuditSubjectKind, np.Steps[0].Node, "没达到")
	conclude("thread:local_audit", planstore.LawStandardSubject, "LAW-9/s1", "达到")
	if g := read("appr_00000000000000c2").Steps[0]; g.Grade != "达到" || g.GradeFrom != planstore.GradeFromVerify {
		t.Fatalf("law_standard conclusion not read: %+v", g)
	}

	// Origin: 2026-12-04, audit e3efb28a: no law in force had a plan item, so
	// a standard is graded by its name alone; the id is matched exactly, so
	// LAW-9/s1 survives twenty-one newer conclusions on LAW-9/s10; a verify's
	// attribution is read (cause is the category, to where it goes, note why).
	attributed := func(id, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": planstore.LawStandardSubject, "id": id}, "verdict": verdict,
			"attribution": map[string]any{"cause": "工具", "to": "5-approvals", "note": "no item"}})
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, "thread:local_audit", "verify", "application/json", body)
			return err
		}))
		time.Sleep(5 * time.Millisecond)
	}
	attributed("LAW-7/s1", "部分")
	for i := range 21 { // distinct bodies: an artifact is stored by its hash
		body, _ := json.Marshal(map[string]any{"schema": planstore.AuditSchema, "subject": map[string]any{"kind": planstore.LawStandardSubject, "id": "LAW-7/s10"}, "verdict": "达到", "n": i})
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, "thread:local_audit", "verify", "application/json", body)
			return err
		}))
		time.Sleep(2 * time.Millisecond)
	}
	grades, err := planstore.LawStandardGrades(ctx, w.rt, []string{"LAW-7/s1", "LAW-7/s10", "LAW-7/s2"})
	ok(t, err)
	g1, found := grades["LAW-7/s1"]
	if !found || g1.Grade != "部分" || g1.By != "thread:local_audit" || g1.Attribution == nil || g1.Attribution.Category != "工具" || g1.Attribution.Destination != "5-approvals" || g1.Attribution.Cause != "no item" {
		t.Fatalf("LAW-7/s1 = %+v (found %v)", g1, found)
	}
	if _, found := grades["LAW-7/s2"]; found || grades["LAW-7/s10"].Grade != "达到" || len(grades) != 2 {
		t.Fatalf("grades = %+v", grades)
	}
}
