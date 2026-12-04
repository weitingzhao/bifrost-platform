package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
)

// The controller's laws step across its two domains (2026-11-30, LAW-10: the
// laws are legislation's, lawstore; the plan tree is the plan's, planstore,
// and neither imports the other): the register takes the cards first, then
// the plan records them as items, both from one read of the cards. These
// tests moved here from lawstore (TestRepealedLawLeavesThePlan, the plan half
// of TestLawFrameRecorded) and planstore (TestLawsViewCountsConclusions) with
// the split, and run the step as the controller does.

const lawsStepTable = "## 登记\n\n| # | 哪天 | 他的话（要点） | 落在哪 | 机器强制 | 状态 | 旧说法 |\n|---|---|---|---|---|---|---|\n" +
	"| 1 | 2026-11-14 | 能不能自己做，看有没有后悔药 | §5 | 签名规则 | 未落 | — |\n" +
	"| 2 | 2026-11-14 | 先找不用卡的路 | §5 | 只有文字 | 已落 | 「旧」 |\n"

// lawsWorld is a migrated, seeded runtime with plan round R2, the approval
// store's executed cards (cards) and the controller's laws step reading
// them and lawsStepTable.
type lawsWorld struct {
	rt    *pgx.Conn
	cards fakeApprovals
	step  func(context.Context) error
}

func newLawsWorld(t *testing.T) *lawsWorld {
	t.Helper()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	w := &lawsWorld{rt: db.Connect(t, db.Runtime), cards: fakeApprovals{}}
	if err := eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := planstore.CreatePlanNode(ctx, tx, "controller", planstore.PlanNode{ID: "R2", Kind: "round", Label: "2", Title: "round 2", Root: "R2"})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	src := agentRuntimeSources(w.cards, nil, nil, nil)
	src.Register.Table = func(context.Context) (string, string, bool) { return lawsStepTable, "OWNER_LAW.md@a", true }
	w.step = lawsStepOf(t, w.rt, src)
	return w
}

// lawsStepOf is the controller's laws step over the sources.
func lawsStepOf(t *testing.T, db eventlog.DB, src agentrtSources) func(context.Context) error {
	t.Helper()
	for _, s := range agentRuntimeController("dev", db, src, nil).Steps {
		if s.Name == "laws" {
			return s.Run
		}
	}
	t.Fatal("the controller has no laws step")
	return nil
}

// execute puts an executed law_amend card in the store and its executed
// event in the ledger, as the approvals and the bus do, then runs the step.
func (w *lawsWorld) execute(t *testing.T, id string, n int, params map[string]any) {
	t.Helper()
	ctx := context.Background()
	w.cards[fmt.Sprint(n)] = approvals.Approval{ID: id, Number: n, Action: "law_amend", Status: approvals.StatusExecuted, Params: params}
	if err := eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:" + id, Type: "approval.card.executed", Actor: "controller",
			Body: map[string]any{"id": id, "card": fmt.Sprintf("#%d", n), "subject": fmt.Sprintf("#%d", n), "key": fmt.Sprintf("#%d", n), "number": n,
				"action": "law_amend", "status": "executed", "ref": "/api/v1/approvals/" + id, "change": "executed"}})
		return err
	}); err != nil {
		t.Fatal(err)
	}
	if err := w.step(ctx); err != nil {
		t.Fatal(err)
	}
}

func (w *lawsWorld) count(t *testing.T, q string, args ...any) int {
	t.Helper()
	var n int
	if err := w.rt.QueryRow(context.Background(), q, args...).Scan(&n); err != nil {
		t.Fatal(err)
	}
	return n
}

func (w *lawsWorld) chainHolds(t *testing.T, stream string) {
	t.Helper()
	if _, err := eventlog.VerifyStream(context.Background(), w.rt, stream); err != nil {
		t.Fatalf("%s: %v", stream, err)
	}
}

func lawStandards(n int) []any {
	var out []any
	for i := 1; i <= n; i++ {
		out = append(out, map[string]any{"id": fmt.Sprintf("s%d", i), "standard": fmt.Sprintf("standard %d", i), "measure": "measure"})
	}
	return out
}

// 2026-11-24, the framework of laws v1: a framed law enacted but not
// enforced is in the register, not in the plan; once a later card turns
// enforcement on, the law goes into the plan, its item named by its number.
func TestLawsStepEnforcedLawGoesIntoThePlan(t *testing.T) {
	t.Parallel()
	w := newLawsWorld(t)
	id := "appr_00000000000000e1"
	frame := map[string]any{"level": 2, "scope": "全系统", "subject": "计划", "modality": "必须", "executor": "legislation"}
	w.execute(t, id, 401, map[string]any{"op": "add", "after": "a framed law", "revert": "r", "standards": lawStandards(1), "frame": frame})
	view, err := lawstore.LawsView(context.Background(), w.rt, lawPlans)
	if err != nil {
		t.Fatal(err)
	}
	if len(view) != 3 || view[2].Law.Law != "3" || view[2].ApprovalID != id {
		t.Fatalf("the register did not take the add: %+v", view)
	}
	if n := w.count(t, `SELECT count(*) FROM agentrt.plan_node WHERE strpos(title, $1) > 0`, id); n != 0 {
		t.Fatalf("a law not enforced has %d plan nodes", n)
	}
	on := "appr_00000000000000e2"
	enforced := map[string]any{"level": 2, "scope": "全系统", "subject": "计划", "modality": "必须", "executor": "legislation", "enforce": lawstore.EnforceOn}
	w.execute(t, on, 402, map[string]any{"op": "amend", "law": "3", "before": "a framed law", "after": "a framed law", "revert": "r",
		"standards": lawStandards(1), "frame": enforced})
	if n := w.count(t, `SELECT count(*) FROM agentrt.plan_node WHERE node_kind = 'item' AND title = $1`,
		"第 3 条 修改（标准版本 "+on+" #402）：a framed law"); n != 1 {
		t.Fatalf("an enforced law has %d plan items titled by its number, want 1", n)
	}
	w.chainHolds(t, planstore.PlanStream("R2"))
}

// 2026-11-24, ISSUE-24: a repealed law must not linger in the system as
// poison. Repealing a law drops the steps not done of its plan item, so it is
// no longer measured; the view does not show it. An added law's item carries
// the number the register gave it in the same step; the two live steps
// before the repeal are the positive control of the drop.
func TestLawsStepRepealedLawLeavesThePlan(t *testing.T) {
	t.Parallel()
	w := newLawsWorld(t)
	add := "appr_00000000000000f1"
	w.execute(t, add, 501, map[string]any{"op": "add", "after": "an enforced law", "revert": "r", "standards": lawStandards(2),
		"frame": map[string]any{"level": 2, "enforce": lawstore.EnforceOn}})
	if n := w.count(t, `SELECT count(*) FROM agentrt.plan_node WHERE node_kind = 'item' AND title = $1`,
		"第 3 条 新增（标准版本 "+add+" #501）：an enforced law"); n != 1 {
		t.Fatalf("the added law's item is not titled by its number (%d)", n)
	}
	live := `SELECT count(*) FROM agentrt.plan_node s JOIN agentrt.plan_node i ON i.plan_node_id = s.parent_plan_node_id
	  WHERE strpos(i.title, $1) > 0 AND s.node_kind = 'step' AND s.state IN ('planned', 'active')`
	if n := w.count(t, live, add); n != 2 {
		t.Fatalf("an enforced law has %d live steps, want 2", n)
	}
	w.execute(t, "appr_00000000000000f2", 502, map[string]any{"op": "repeal_many", "revert": "r",
		"repeals": []any{map[string]any{"law": "3", "before": "an enforced law", "reason": "test"}}})
	if err := w.step(context.Background()); err != nil {
		t.Fatal(err)
	}
	if n := w.count(t, live, add); n != 0 {
		t.Fatalf("a repealed law has %d live steps, want 0", n)
	}
	view, err := lawstore.LawsView(context.Background(), w.rt, lawPlans)
	if err != nil {
		t.Fatal(err)
	}
	for _, v := range view {
		if v.Law.Law == "3" {
			t.Fatalf("the repealed law 3 is in the view: %+v", v)
		}
	}
	w.chainHolds(t, planstore.PlanStream("R2"))
}

// 2026-11-24, closed loop standard 2 (the Owner reads on a page how many
// standards of a law are reached, missed and unmeasured; the audit line's
// fold: 部分 and 没达到 are missed, 没核 and no conclusion unmeasured). An
// approved add becomes a law with an item; the audit's verify conclusions on
// its steps are counted by the latest in the register's view
// (lawstore.LawsView); a later one replaces an earlier one; a note's
// 「结论」 line counts for nothing (2026-12-04).
func TestLawsViewCountsConclusions(t *testing.T) {
	t.Parallel()
	w := newLawsWorld(t)
	ctx := context.Background()
	id := "appr_00000000000000c1"
	w.execute(t, id, 201, map[string]any{"op": "add", "after": "a law", "revert": "r", "standards": lawStandards(4)})
	lawOf := func() lawstore.LawView {
		t.Helper()
		view, err := lawstore.LawsView(ctx, w.rt, lawPlans)
		if err != nil {
			t.Fatal(err)
		}
		for _, v := range view {
			if v.Law.Law == "1" && (v.Item != "" || v.Counts != nil) {
				t.Fatalf("a transcribed law has an item: %+v", v)
			}
			if v.ApprovalID == id {
				return v
			}
		}
		return lawstore.LawView{}
	}
	law := lawOf()
	if law.Law.Law != "3" || law.Item == "" || len(law.Steps) != 4 || law.Counts == nil || law.Counts.Unmeasured != 4 {
		t.Fatalf("law before any conclusion = %+v", law)
	}
	audit := actor.Writer{Actor: "thread:audit", Token: "fixture-operator-1"}
	planstore.SetAuditors(func() []string { return []string{"thread:audit"} })
	t.Cleanup(func() { planstore.SetAuditors(nil) })
	post := func(key, step, text string) {
		if _, err := planstore.PostPlanNote(ctx, w.rt, audit, key, step, text); err != nil {
			t.Fatal(err)
		}
	}
	// Since 2026-12-02 the audit concludes by verify artifacts; a note's
	// 「结论」 line grades nothing (audit m_01M8ZW9EP9RF576Y4G3615D9B8).
	conclude := func(step, verdict string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"schema": "audit.conclusion/v1", "subject": map[string]any{"kind": "plan_step", "id": step}, "verdict": verdict})
		if err := eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := artifact.PutArtifact(ctx, tx, audit.Actor, "verify", "application/json", body)
			return err
		}); err != nil {
			t.Fatal(err)
		}
		time.Sleep(5 * time.Millisecond) // created_at orders the conclusions
	}
	post("a0", law.Steps[2].Node, "结论 s3：达到｜标准版本 "+id)
	conclude(law.Steps[0].Node, "没达到")
	conclude(law.Steps[0].Node, "达到")
	conclude(law.Steps[1].Node, "没核")
	conclude(law.Steps[1].Node, "部分")
	conclude(law.Steps[2].Node, "没核")
	post("a5", law.Steps[3].Node, "归因 s4：类别 工具｜原因 none｜去向 修")
	post("a6", law.Steps[0].Node, "归因 s1（更正，替换上一条）：类别 法｜原因：标准按层分，领域没有层｜去向 改标准开新票｜标准版本 "+id)
	law = lawOf()
	if c := law.Counts; c.Reached != 1 || c.Missed != 1 || c.Unmeasured != 2 {
		t.Fatalf("counts = %+v; want 1 reached, 1 missed, 2 unmeasured", c)
	}
	if law.Steps[0].Grade != "达到" || law.Steps[3].Grade != "" {
		t.Fatalf("steps = %+v", law.Steps)
	}
	// Audit verdict b57d257c (2026-12-04): the Laws page showed grades with no author or date; GET /laws signs each
	// (a note's attribution carries its time only: its writer sits in the event table, eventlog's).
	if s := law.Steps[0]; s.GradeFrom != planstore.GradeFromVerify || s.GradeBy != "thread:audit" || s.GradeAt == nil || s.GradeRef == "" {
		t.Fatalf("s1 grade not signed: %+v", s)
	}
	if s := law.Steps[3]; s.GradeFrom != "" || s.GradeAt != nil {
		t.Fatalf("an ungraded step carries a signature: %+v", s)
	}
	// The attributions, as data (2026-11-24, the audit line's page).
	if a := law.Steps[3].Attribution; a == nil || a.Category != "工具" || a.Cause != "none" || a.Destination != "修" || a.At == nil {
		t.Fatalf("s4 attribution = %+v", a)
	}
	if a := law.Steps[0].Attribution; a == nil || a.Category != "法" || a.Cause != "标准按层分，领域没有层" || a.Version != id {
		t.Fatalf("s1 attribution = %+v", a)
	}
	if law.Steps[1].Attribution != nil {
		t.Fatalf("s2 has no attribution: %+v", law.Steps[1].Attribution)
	}
	w.chainHolds(t, planstore.PlanStream("R2"))
}

// Origin: 2026-11-30, the laws step split into the register's half
// (lawstore) and the plan's (planloop): before the split, a table that read
// but did not transcribe held back every card. The step keeps that: the
// cards are not read and the plan records nothing. The tests above, whose
// table transcribes, are its positive control.
func TestLawsStepHoldsThePlanWhenTheTableFails(t *testing.T) {
	reads := 0
	src := agentRuntimeSources(nil, nil, nil, nil)
	src.Register.Table = func(context.Context) (string, string, bool) { return "no register here", "OWNER_LAW.md@x", true }
	src.Register.Cards = func(context.Context) ([]lawstore.LawCard, bool) { reads++; return nil, true }
	err := lawsStepOf(t, nil, src)(context.Background())
	if !errors.Is(err, lawstore.ErrRegisterBehind) || reads != 0 {
		t.Fatalf("err = %v, cards read %d times; want the register behind and no read", err, reads)
	}
}
