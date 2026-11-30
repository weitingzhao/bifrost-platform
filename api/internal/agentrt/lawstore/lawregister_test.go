package lawstore_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
)

const lawTable = "# Owner 定的法\n\n| 栏 | 写什么 |\n|---|---|\n| 1 | 不是法 |\n\n## 登记\n\n" +
	"| # | 哪天 | 他的话（要点） | 落在哪 | 机器强制 | 状态 | 旧说法 |\n|---|---|---|---|---|---|---|\n" +
	"| 1 | 2026-11-14 | 能不能自己做，看有没有后悔药 | `a|b` §5 | 签名规则 | 未落 | — |\n" +
	"| 2 | 2026-11-14 | 先找不用卡的路 | §5 | 只有文字 | 已落 | 「旧」 |\n"

// 2026-11-23, LAW-6: a ticket for a law changes a real record of the law in
// the system. The table parses (a pipe inside backticks is text; the 「栏」
// table above 「## 登记」 is not a law).
func TestParseLawTable(t *testing.T) {
	rows, err := lawstore.ParseLawTable(lawTable)
	ok(t, err)
	if len(rows) != 2 || rows[0].Law != "1" || rows[0].Where != "`a|b` §5" || rows[1].OldWording != "「旧」" {
		t.Fatalf("rows = %+v", rows)
	}
	if _, err := lawstore.ParseLawTable("no register"); err == nil {
		t.Fatal("a file without 「## 登记」 parsed")
	}
}

// The register: the table is transcribed once and again only where it
// changed; an approved add takes the next number, an amend a new version, a
// repeal the status 废止; a law a card changed is no longer moved by the
// file; a card is written once; an add waits while the register is empty.
func TestLawRegister(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	announce := func(id string, n int) {
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:" + id, Type: "approval.card.executed", Actor: "controller",
				Body: map[string]any{"id": id, "card": fmt.Sprintf("#%d", n), "subject": fmt.Sprintf("#%d", n), "key": fmt.Sprintf("#%d", n), "number": n, "action": "law_amend",
					"status": "executed", "ref": "/api/v1/approvals/" + id, "change": "executed"}})
			return err
		}))
	}
	add := lawstore.LawCard{ApprovalID: "appr_00000000000000b1", Number: 101, Op: "add", After: "structure follows need", DecidedOn: "2026-11-23",
		Standards: []lawstore.LawStandard{{ID: "s1", Standard: "zero by hand", Measure: "Audit counts"}}}
	announce(add.ApprovalID, 101)

	// Empty register: the add waits for its number; its item is still planned.
	_, err := planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{add})
	ok(t, err)
	if next, err := lawstore.NextLawNumber(ctx, w.rt); err != nil || next != "" {
		t.Fatalf("next of an empty register = %q %v", next, err)
	}

	rows, err := lawstore.ParseLawTable(lawTable)
	ok(t, err)
	n, err := lawstore.TranscribeLaws(ctx, w.rt, rows, "OWNER_LAW.md@a")
	ok(t, err)
	if n != 2 {
		t.Fatalf("transcribed %d, want 2", n)
	}
	if n, _ = lawstore.TranscribeLaws(ctx, w.rt, rows, "OWNER_LAW.md@b"); n != 0 {
		t.Fatalf("an unchanged table transcribed %d again", n)
	}
	// 2026-11-24, the switch (charters/1-plan.md §7): once the register has
	// laws, a row with a new number is not taken; a new law comes only by a
	// law_amend card.
	handAdded := append(append([]lawstore.LawRow(nil), rows...), lawstore.LawRow{Law: "9", SaidOn: "2026-11-24", Text: "written in by hand", Status: "未落"})
	if n, _ = lawstore.TranscribeLaws(ctx, w.rt, handAdded, "OWNER_LAW.md@hand"); n != 0 {
		t.Fatalf("a hand-added law was transcribed (%d)", n)
	}
	if _, have, _ := lawstore.CurrentLaw(ctx, w.rt, "9"); have {
		t.Fatal("law 9 is in the register though no card added it")
	}
	if next, _ := lawstore.NextLawNumber(ctx, w.rt); next != "3" {
		t.Fatalf("next = %q, want 3", next)
	}

	// Now the add takes 3; once, however often it is found.
	for range 2 {
		_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{add})
		ok(t, err)
	}
	l3, have, err := lawstore.CurrentLaw(ctx, w.rt, "3")
	ok(t, err)
	if !have || l3.Op != "add" || l3.Text != "structure follows need" || l3.ApprovalID != add.ApprovalID || l3.SaidOn != "2026-11-23" || l3.Version != 1 {
		t.Fatalf("law 3 = %+v", l3)
	}
	if c := w.count(t, `SELECT count(*) FROM agentrt.event WHERE event_type = 'law_recorded' AND body_json->>'approval_id' = $1`, add.ApprovalID); c != 1 {
		t.Fatalf("the add is in the register %d times", c)
	}

	// An amend of 2 is a new version; then the file no longer moves 2.
	amend := lawstore.LawCard{ApprovalID: "appr_00000000000000b2", Number: 102, Op: "amend", Law: "2", Before: "先找不用卡的路", After: "先找不用卡的路，找不到再建卡",
		Standards: []lawstore.LawStandard{{ID: "s1", Standard: "cards per week falls", Measure: "list_requests"}}}
	announce(amend.ApprovalID, 102)
	_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{amend})
	ok(t, err)
	changed := append([]lawstore.LawRow(nil), rows...)
	changed[1].Text = "the file's own new words"
	changed[0].Status = "已落"
	if n, _ = lawstore.TranscribeLaws(ctx, w.rt, changed, "OWNER_LAW.md@c"); n != 1 {
		t.Fatalf("transcribed %d; want 1 (law 1 changed, law 2 is the card's)", n)
	}
	l2, _, _ := lawstore.CurrentLaw(ctx, w.rt, "2")
	if l2.Version != 2 || l2.Op != "amend" || l2.Text != amend.After || l2.Where != "§5" {
		t.Fatalf("law 2 = %+v", l2)
	}
	if l1, _, _ := lawstore.CurrentLaw(ctx, w.rt, "1"); l1.Version != 2 || l1.Status != "已落" {
		t.Fatalf("law 1 = %+v", l1)
	}

	// A repeal keeps the text and says 废止; a card on a law not in the
	// register is refused.
	repeal := lawstore.LawCard{ApprovalID: "appr_00000000000000b3", Number: 103, Op: "repeal", Law: "1", Before: "能不能自己做，看有没有后悔药"}
	announce(repeal.ApprovalID, 103)
	_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{repeal})
	ok(t, err)
	if l1, _, _ := lawstore.CurrentLaw(ctx, w.rt, "1"); l1.Status != lawstore.RepealedStatus || l1.Text != rows[0].Text || l1.Op != "repeal" {
		t.Fatalf("law 1 after the repeal = %+v", l1)
	}
	ghost := lawstore.LawCard{ApprovalID: "appr_00000000000000b4", Number: 104, Op: "amend", Law: "99", Before: "x", After: "y"}
	announce(ghost.ApprovalID, 104)
	if _, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{ghost}); err == nil {
		t.Fatal("an amend of a law the register does not hold was taken")
	}
	// A batch repeal (2026-11-24): each law it names becomes 废止, with the
	// card and the reason as its source; once, however often it is found.
	batch := lawstore.LawCard{ApprovalID: "appr_00000000000000b5", Number: 105, Op: "repeal_many",
		Repeals: []lawstore.LawRepeal{{Law: "2", Before: amend.After, Reason: "duplicate of 3"}, {Law: "3", Before: "structure follows need", Reason: "not a law"}}}
	announce(batch.ApprovalID, 105)
	for range 2 {
		_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{batch})
		ok(t, err)
	}
	for _, n := range []string{"2", "3"} {
		l, _, _ := lawstore.CurrentLaw(ctx, w.rt, n)
		if l.Status != lawstore.RepealedStatus || l.Op != "repeal" || l.ApprovalID != batch.ApprovalID {
			t.Fatalf("law %s after the batch = %+v", n, l)
		}
	}
	if c := w.count(t, `SELECT count(*) FROM agentrt.event WHERE event_type = 'law_recorded' AND body_json->>'approval_id' = $1`, batch.ApprovalID); c != 2 {
		t.Fatalf("the batch wrote %d records, want 2", c)
	}
	laws, err := lawstore.CurrentLaws(ctx, w.rt)
	ok(t, err)
	if len(laws) != 3 || laws[0].Law != "1" || laws[2].Law != "3" {
		t.Fatalf("laws = %+v", laws)
	}
	for _, s := range []string{"law:1", "law:2", "law:3"} {
		w.chainHolds(t, s)
	}
}

// 2026-11-24, the framework of laws v1: an approved card's frame is recorded
// with the law, what it supersedes is repealed with it, and the register
// reads each law's state (a framed card's law 现行, a superseded one 废止;
// 2026-11-25, LAW-1 四 / ISSUE-104: a transcribed row without a frame is
// 现行 with fields missing).
func TestLawFrameRecorded(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	rows, err := lawstore.ParseLawTable(lawTable)
	ok(t, err)
	_, err = lawstore.TranscribeLaws(ctx, w.rt, rows, "OWNER_LAW.md@a")
	ok(t, err)
	id := "appr_00000000000000e1"
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:" + id, Type: "approval.card.executed", Actor: "controller",
			Body: map[string]any{"id": id, "card": "#401", "subject": "#401", "key": "#401", "number": 401, "action": "law_amend",
				"status": "executed", "ref": "/api/v1/approvals/" + id, "change": "executed"}})
		return err
	}))
	lv := 2
	card := lawstore.LawCard{ApprovalID: id, Number: 401, Op: "add", After: "a framed law",
		Standards: []lawstore.LawStandard{{ID: "s1", Standard: "x", Measure: "y"}},
		Frame: &lawstore.LawFrame{Level: &lv, Scope: "全系统", Subject: "计划", Modality: "必须", Executor: "legislation",
			Supersedes: []string{"1"}, Review: &lawstore.LawReview{By: "audit", At: "2026-11-24T10:00Z", Verdict: "可量"}}}
	_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{card})
	ok(t, err)
	// Enacted, not enforced: in the register, not in the plan.
	if n := w.count(t, `SELECT count(*) FROM agentrt.plan_node WHERE strpos(title, $1) > 0`, id); n != 0 {
		t.Fatalf("a law not enforced has %d plan nodes", n)
	}
	l3, _, err := lawstore.CurrentLaw(ctx, w.rt, "3")
	ok(t, err)
	if l3.Frame == nil || l3.Frame.Level == nil || *l3.Frame.Level != 2 || l3.Frame.Subject != "计划" || l3.Frame.Review == nil || l3.Frame.Review.Verdict != "可量" {
		t.Fatalf("law 3's frame = %+v", l3.Frame)
	}
	view, err := lawstore.LawsView(ctx, w.rt)
	ok(t, err)
	state := map[string]string{}
	for _, v := range view {
		state[v.Law.Law] = v.State
	}
	// The superseded law 1 is repealed and gone from the view (Owner
	// 2026-11-24: a repealed law must not linger as poison).
	if _, seen := state["1"]; seen || state["2"] != lawstore.StateInForce || state["3"] != lawstore.StateInForce {
		t.Fatalf("states = %v", state)
	}
	w.chainHolds(t, "law:1")

	// Enforcement turned on by a later card: the law goes into the plan.
	on := "appr_00000000000000e2"
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:" + on, Type: "approval.card.executed", Actor: "controller",
			Body: map[string]any{"id": on, "card": "#402", "subject": "#402", "key": "#402", "number": 402, "action": "law_amend",
				"status": "executed", "ref": "/api/v1/approvals/" + on, "change": "executed"}})
		return err
	}))
	enforced := *card.Frame
	enforced.Supersedes, enforced.Enforce = nil, lawstore.EnforceOn
	_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{{ApprovalID: on, Number: 402, Op: "amend", Law: "3", Before: "a framed law",
		After: "a framed law", Standards: card.Standards, Frame: &enforced}})
	ok(t, err)
	if n := w.count(t, `SELECT count(*) FROM agentrt.plan_node WHERE node_kind = 'item' AND strpos(title, $1) > 0`, on); n != 1 {
		t.Fatalf("an enforced law has %d plan items, want 1", n)
	}
	if l, _, _ := lawstore.CurrentLaw(ctx, w.rt, "3"); l.Frame == nil || l.Frame.Enforce != lawstore.EnforceOn || l.Version != 2 {
		t.Fatalf("law 3 after enforcement = %+v", l)
	}
}

// 2026-11-24, ISSUE-24: a repealed law must not linger in the system as poison.
// Repealing a law drops the steps not done of its plan item, so it is no
// longer measured; the view does not show it; a card citing it is refused.
func TestRepealedLawLeavesThePlan(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	rows, err := lawstore.ParseLawTable(lawTable)
	ok(t, err)
	_, err = lawstore.TranscribeLaws(ctx, w.rt, rows, "OWNER_LAW.md@a")
	ok(t, err)
	announce := func(id string, n int) {
		ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
			_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "card:" + id, Type: "approval.card.executed", Actor: "controller",
				Body: map[string]any{"id": id, "card": fmt.Sprintf("#%d", n), "subject": fmt.Sprintf("#%d", n), "key": fmt.Sprintf("#%d", n), "number": n,
					"action": "law_amend", "status": "executed", "ref": "/api/v1/approvals/" + id, "change": "executed"}})
			return err
		}))
	}
	lv := 2
	add := lawstore.LawCard{ApprovalID: "appr_00000000000000f1", Number: 501, Op: "add", After: "an enforced law",
		Standards: []lawstore.LawStandard{{ID: "s1", Standard: "x", Measure: "y"}, {ID: "s2", Standard: "x2", Measure: "y2"}},
		Frame:     &lawstore.LawFrame{Level: &lv, Enforce: lawstore.EnforceOn}}
	announce(add.ApprovalID, 501)
	_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{add})
	ok(t, err)
	live := `SELECT count(*) FROM agentrt.plan_node s JOIN agentrt.plan_node i ON i.plan_node_id = s.parent_plan_node_id
	  WHERE strpos(i.title, $1) > 0 AND s.node_kind = 'step' AND s.state IN ('planned', 'active')`
	if n := w.count(t, live, add.ApprovalID); n != 2 {
		t.Fatalf("an enforced law has %d live steps, want 2", n)
	}
	rep := lawstore.LawCard{ApprovalID: "appr_00000000000000f2", Number: 502, Op: "repeal_many",
		Repeals: []lawstore.LawRepeal{{Law: "3", Before: "an enforced law", Reason: "test"}}}
	announce(rep.ApprovalID, 502)
	for range 2 {
		_, err = planstore.RecordLaws(ctx, w.rt, []lawstore.LawCard{rep})
		ok(t, err)
	}
	if n := w.count(t, live, add.ApprovalID); n != 0 {
		t.Fatalf("a repealed law has %d live steps, want 0", n)
	}
	view, err := lawstore.LawsView(ctx, w.rt)
	ok(t, err)
	for _, v := range view {
		if v.Law.Law == "3" {
			t.Fatalf("the repealed law 3 is in the view: %+v", v)
		}
	}
	w.chainHolds(t, planstore.PlanStream(root))
}

// Origin: 2026-11-25, LAW-1 四 / ISSUE-104: the register no longer reads
// absorbs, but older records in the ledger still carry it (the data is not
// changed). Such a record reads as it stands, its other frame fields kept,
// and is in force.
func TestOldAbsorbsIsIgnored(t *testing.T) {
	t.Parallel()
	w := newKernelWorld(t)
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: lawstore.LawStream("90"), Type: "law_recorded", Actor: "controller",
			Body: map[string]any{"law": "90", "version": 1, "op": "add", "text": "an old law", "status": "已批", "source": "law_amend appr_x",
				"frame": map[string]any{"level": 2, "subject": "立法", "absorbs": []any{"1", "2"}}}})
		return err
	}))
	l, have, err := lawstore.CurrentLaw(ctx, w.rt, "90")
	ok(t, err)
	if !have || l.Frame == nil || l.Frame.Level == nil || *l.Frame.Level != 2 || l.Frame.Subject != "立法" {
		t.Fatalf("an old record with absorbs = %+v (frame %+v)", l, l.Frame)
	}
	if st := lawstore.LawState(l, time.Now()); st != lawstore.StateInForce {
		t.Fatalf("its state = %s", st)
	}
	view, err := lawstore.LawsView(ctx, w.rt)
	ok(t, err)
	if len(view) != 1 || view[0].Law.Law != "90" {
		t.Fatalf("view = %+v", view)
	}
}
