package lawstore_test

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

func unchanged() map[string]string {
	t := map[string]string{}
	for _, k := range lawstore.TextTableKeys {
		t[k] = "不变：同前"
	}
	return t
}

// lawsForText registers a belief and a basic law (DAO-1, LAW-1) to keep the text of.
func lawsForText(t *testing.T, w *world) {
	t.Helper()
	rows, err := lawstore.ParseLawTable(lawTable)
	ok(t, err)
	_, err = lawstore.TranscribeLaws(ctx, w.rt, rows, "OWNER_LAW.md@a")
	ok(t, err)
	lv := func(n int) *int { return &n }
	std := []lawstore.LawStandard{{ID: "s1", Standard: "x", Measure: "count y"}}
	batch := lawstore.LawCard{ApprovalID: "appr_00000000000000b1", Number: 921, Op: "add_many", Adds: []lawstore.LawCard{
		{Op: "add", After: "a belief", Standards: std, Frame: &lawstore.LawFrame{Level: lv(0)}},
		{Op: "add", After: "一、Agents answer within 2 days.\n二、See LAW-1 一.", Standards: std, Frame: &lawstore.LawFrame{Level: lv(2)}}}}
	_, err = lawstore.RegisterCards(ctx, w.rt, []lawstore.LawCard{batch})
	ok(t, err)
}

// LAW-20 三, 2026-12-01: the legislation line keeps a law's text without a ticket; a wording-only
// version may be sampled; the 道 is refused; the audit line's meaning_changed reverts the version.
func TestMaintainTextAndJudge(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	before := "一、Agents answer within 2 days.\n二、See LAW-1 一."
	v, err := lawstore.MaintainText(ctx, w.rt, "thread:local_plan", "LAW-1",
		lawstore.TextEdit{Before: before, After: "一、Agents reply within 2 days.\n二、See LAW-1 一.", Table: unchanged(), Batch: "b1"})
	ok(t, err)
	if v.Version != 2 || v.MustCheck {
		t.Fatalf("a wording version is version 2 and may be sampled, got %+v", v)
	}
	l, _, _ := lawstore.CurrentLaw(ctx, w.rt, "4")
	if l.Op != "text" || !strings.Contains(l.Text, "reply") || l.ApprovalID != "appr_00000000000000b1" || l.Frame == nil {
		t.Fatalf("the register reads the version as the law, frame and card kept: %+v", l)
	}
	// A version that moves a number must be checked one by one.
	v, err = lawstore.MaintainText(ctx, w.rt, "thread:local_plan", "LAW-1",
		lawstore.TextEdit{Before: l.Text, After: "一、Agents reply within 3 days.\n二、See LAW-1 一.", Table: unchanged(), Batch: "b2"})
	ok(t, err)
	if !v.MustCheck || v.Reasons[0] != "numbers" {
		t.Fatalf("a moved number is checked one by one, got %+v", v)
	}
	res, err := lawstore.JudgeText(ctx, w.rt, "thread:local_audit", "LAW-1", 3, lawstore.TextVerdictChanged, "numbers: 2 days to 3")
	ok(t, err)
	if !res.Reverted {
		t.Fatalf("meaning_changed on the law as it stands reverts it, got %+v", res)
	}
	if l, _, _ := lawstore.CurrentLaw(ctx, w.rt, "4"); l.Op != "text_revert" || !strings.Contains(l.Text, "2 days") {
		t.Fatalf("after the revert the law is version 2's text, got %+v", l)
	}
	if _, err := lawstore.JudgeText(ctx, w.rt, "thread:local_audit", "LAW-1", 3, lawstore.TextVerdictOK, ""); err == nil {
		t.Fatal("a second verdict on the same version was written")
	}
	r, err := lawstore.TextMaintenance(ctx, w.rt, time.Now())
	ok(t, err)
	if len(r.Versions) != 2 || r.Reverts != 1 {
		t.Fatalf("readings: two text versions and one revert, got %+v", r)
	}
}

// Control for the case above: what LAW-20 keeps out is refused and nothing is written.
func TestMaintainTextRefusals(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	before := "一、Agents answer within 2 days.\n二、See LAW-1 一."
	short := unchanged()
	delete(short, "frame")
	moved := unchanged()
	moved["scope"] = "改了：范围变大"
	for name, c := range map[string]struct {
		code string
		e    lawstore.TextEdit
	}{
		"the 道":               {"DAO-1", lawstore.TextEdit{Before: "a belief", After: "a belief, reworded", Table: unchanged(), Batch: "b"}},
		"a missing item":      {"LAW-1", lawstore.TextEdit{Before: before, After: before + " ", Table: short, Batch: "b"}},
		"an item changed":     {"LAW-1", lawstore.TextEdit{Before: before, After: before + " ", Table: moved, Batch: "b"}},
		"a stale before":      {"LAW-1", lawstore.TextEdit{Before: "old text", After: before + " ", Table: unchanged(), Batch: "b"}},
		"nothing changes":     {"LAW-1", lawstore.TextEdit{Before: before, After: before, Table: unchanged(), Batch: "b"}},
		"an unknown standard": {"LAW-1", lawstore.TextEdit{Before: before, After: before, Measures: map[string]string{"s9": "z"}, Table: unchanged(), Batch: "b"}},
	} {
		if _, err := lawstore.MaintainText(ctx, w.rt, "thread:local_plan", c.code, c.e); err == nil {
			t.Fatalf("%s: written", name)
		}
	}
	if l, _, _ := lawstore.CurrentLaw(ctx, w.rt, "4"); l.Version != 1 {
		t.Fatalf("a refused version wrote the law: %+v", l)
	}
	// A measure's new text is a text version, always checked one by one.
	v, err := lawstore.MaintainText(ctx, w.rt, "thread:local_plan", "LAW-1",
		lawstore.TextEdit{Before: before, After: before, Measures: map[string]string{"s1": "count y, per week"}, Table: unchanged(), Batch: "b3"})
	ok(t, err)
	if !v.MustCheck {
		t.Fatalf("a measure version is checked one by one, got %+v", v)
	}
}

// Audit review 2026-12-01: 「两个工作日」 to 「三个工作日」 moves a number and must be checked one by one.
func TestTextNumbersInWords(t *testing.T) {
	why := lawstore.MustCheckForTest("LAW-1", "审计两个工作日内给结论。", "审计三个工作日内给结论。", false)
	if len(why) == 0 || why[0] != "numbers" {
		t.Fatalf("a number written in words moved, got %v", why)
	}
	if why := lawstore.MustCheckForTest("LAW-1", "不超过一成。", "不超过两成。", false); len(why) == 0 {
		t.Fatal("一成 to 两成 moved a number")
	}
}
