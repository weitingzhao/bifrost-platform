package lawstore_test

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

func citersIndex(line int) lawstore.CitersIndex {
	return lawstore.CitersIndex{
		CommitSet: map[string]string{"bifrost-platform": "a409319ad37abd6f6a405f68d1438bd880639b0b", "bifrost-trade-infra": "433f19f73191832ce49abb013213dc824ba94c74"},
		CheckedAt: "2026-12-01T06:30:00Z",
		Citers: map[string][]lawstore.CiterRef{
			"LAW-1.1":  {{Domain: "plan", Repo: "bifrost-platform", File: "api/internal/agentrt/lawstore/lawtext.go", Line: line}},
			"LAW-1":    {{Domain: "audit", Repo: "bifrost-trade-infra", File: "scripts/laws/debt_scan.py", Line: 2}},
			"LAW-10.1": {{Domain: "foundation", Repo: "bifrost-platform", File: "api/internal/catalog/domain.go", Line: 17}},
		},
	}
}

// LAW-20 三, 2026-12-01: a law that changes tells each domain citing it, once; the index is
// kept only when it changes, and a letter says which day an index older than a week is of.
func TestCitersIndexAndLetters(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	weekAgo := time.Now().Add(-10 * 24 * time.Hour)
	old := eventlog.WithEventClock(ctx, func() time.Time { return weekAgo })
	got, err := lawstore.RecordCiters(old, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	if !got.Recorded || got.Refs != 3 || got.Clauses != 3 {
		t.Fatalf("first index: %+v", got)
	}
	again, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	if again.Recorded || again.Digest != got.Digest {
		t.Fatalf("the same index again is kept: %+v", again)
	}
	v, err := lawstore.Citers(ctx, w.rt, "LAW-1")
	ok(t, err)
	if !v.Indexed || len(v.Citers) != 2 || v.Refs != 3 {
		t.Fatalf("LAW-1 has its bare cite and clause 1: %+v", v)
	}

	lawsForText(t, w)
	letters := map[string][]string{}
	n := lawstore.CitersNotify{
		Owners: func(d string) []string {
			return map[string][]string{"plan": {"thread:plan"}, "audit": {"thread:audit"}}[d]
		},
		Post: func(_ context.Context, _ pgx.Tx, to, body string) error {
			letters[to] = append(letters[to], body)
			return nil
		},
	}
	sent, err := lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if sent != 2 || len(letters["thread:plan"]) != 1 || len(letters["thread:audit"]) != 1 {
		t.Fatalf("LAW-1's two citing domains each get one letter: %d %v", sent, letters)
	}
	var env struct{ Summary, Text string }
	ok(t, json.Unmarshal([]byte(letters["thread:plan"][0]), &env))
	if !strings.Contains(env.Text, "bifrost-platform@a409319ad37a:api/internal/agentrt/lawstore/lawtext.go:5") || !strings.Contains(env.Text, weekAgo.UTC().Format("2006-01-02")) {
		t.Fatalf("the letter names the place at the commit it was read at, and the index's day: %s", env.Text)
	}
	if strings.Contains(letters["thread:plan"][0], "LAW-10") {
		t.Fatalf("LAW-10's citers are not LAW-1's: %s", env.Text)
	}
	sent, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if sent != 0 {
		t.Fatalf("a law is told once per record, got %d more", sent)
	}
}

// Laws recorded before any index was kept are not told: nothing said who cited them then.
func TestCitersLettersWaitForAnIndex(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	n := lawstore.CitersNotify{Owners: func(string) []string { return []string{"thread:x"} },
		Post: func(context.Context, pgx.Tx, string, string) error { t.Fatal("no letter before an index"); return nil }}
	sent, err := lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	_, err = lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	sent2, err := lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if sent+sent2 != 0 {
		t.Fatalf("letters for laws recorded before the first index: %d", sent+sent2)
	}
}

func TestCitersIndexRefusals(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	for name, mut := range map[string]func(*lawstore.CitersIndex){
		"clause": func(ix *lawstore.CitersIndex) { ix.Citers["law-1"] = ix.Citers["LAW-1"] },
		"repo": func(ix *lawstore.CitersIndex) {
			ix.Citers["LAW-2"] = []lawstore.CiterRef{{Domain: "plan", Repo: "bifrost-ui", File: "a.ts", Line: 1}}
		},
		"file": func(ix *lawstore.CitersIndex) {
			ix.Citers["LAW-2"] = []lawstore.CiterRef{{Domain: "plan", Repo: "bifrost-platform", File: "../a", Line: 1}}
		},
		"commit":     func(ix *lawstore.CitersIndex) { ix.CommitSet["bifrost-platform"] = "main" },
		"checked_at": func(ix *lawstore.CitersIndex) { ix.CheckedAt = "yesterday" },
		"no commits": func(ix *lawstore.CitersIndex) { ix.CommitSet = nil },
	} {
		ix := citersIndex(5)
		mut(&ix)
		if _, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, ix); err == nil {
			t.Errorf("%s: an index that is not one is kept", name)
		}
	}
	if _, err := lawstore.Citers(ctx, w.rt, "LAW 1"); err == nil {
		t.Error("a clause that is not one is read")
	}
}

// 2026-12-02 laws-checkup run: the checkup's thread posted the index before any other write of
// its own and the event's actor foreign key refused it (422). A thread writing for the first time
// is registered by the index route itself.
func TestCitersIndexRegistersAFirstTimeThread(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	got, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "thread:cronjob:laws-checkup", Token: "reporter"}, citersIndex(5))
	ok(t, err)
	if !got.Recorded {
		t.Fatalf("the index of a first-time thread was not kept: %+v", got)
	}
}

// 2026-12-03: LAW-1 version 14 moved only a measure and every domain citing LAW-1
// got a letter to check 144 places that say the same as before; a text version
// with the same text writes no letter, and one that changes the text still does.
func TestCitersLettersSkipAMeasureOnlyVersion(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	_, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	sent := 0
	n := lawstore.CitersNotify{Owners: func(string) []string { return []string{"thread:x"} },
		Post: func(context.Context, pgx.Tx, string, string) error { sent++; return nil }}
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	text := "一、Agents answer within 2 days.\n二、See LAW-1 一."
	_, err = lawstore.MaintainText(ctx, w.rt, "thread:local_plan", "LAW-1",
		lawstore.TextEdit{Before: text, After: text, Measures: map[string]string{"s1": "count y, by week"}, Table: unchanged(), Batch: "m1"})
	ok(t, err)
	sent = 0
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if sent != 0 {
		t.Fatalf("a measure-only version wrote %d letters", sent)
	}
	// Positive control: a version that changes the text is still told.
	_, err = lawstore.MaintainText(ctx, w.rt, "thread:local_plan", "LAW-1",
		lawstore.TextEdit{Before: text, After: "一、Agents reply within 2 days.\n二、See LAW-1 一.", Table: unchanged(), Batch: "m2"})
	ok(t, err)
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if sent == 0 {
		t.Fatal("a version that changes the text wrote no letter")
	}
}

// 2026-12-05: law ticket #899 amended seven laws; three of them (LAW-11, 15, 17) kept their
// text and moved only standards, yet every citing domain got a letter, and the lines asked the
// legislation line which clauses had changed (foundation: about 130 places). A ticket that keeps
// the text writes no letter; one that changes it names the clauses it changed.
func TestCitersLettersForATicketNameTheChangedClauses(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	_, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	var letters []string
	n := lawstore.CitersNotify{Owners: func(string) []string { return []string{"thread:x"} },
		Post: func(_ context.Context, _ pgx.Tx, _ string, body string) error { letters = append(letters, body); return nil }}
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	text := "一、Agents answer within 2 days.\n二、See LAW-1 一."
	std := []lawstore.LawStandard{{ID: "s1", Standard: "x", Measure: "count y, by week"}}
	keep := lawstore.LawCard{ApprovalID: "appr_00000000000000c1", Number: 931, Op: "amend", Law: "4", Before: text, After: text, Standards: std}
	_, err = lawstore.RegisterCards(ctx, w.rt, []lawstore.LawCard{keep})
	ok(t, err)
	letters = nil
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if len(letters) != 0 {
		t.Fatalf("a ticket that keeps the text wrote %d letters", len(letters))
	}
	// Positive control: a ticket that changes clause 二 and adds 三 is told, and says so.
	after := "一、Agents answer within 2 days.\n二、See LAW-1 一 and LAW-10.\n三、A new clause."
	change := lawstore.LawCard{ApprovalID: "appr_00000000000000c2", Number: 932, Op: "amend", Law: "4", Before: text, After: after, Standards: std}
	_, err = lawstore.RegisterCards(ctx, w.rt, []lawstore.LawCard{change})
	ok(t, err)
	_, err = lawstore.NotifyCiters(ctx, w.rt, n, time.Now())
	ok(t, err)
	if len(letters) == 0 {
		t.Fatal("a ticket that changes the text wrote no letter")
	}
	var env struct{ Text string }
	ok(t, json.Unmarshal([]byte(letters[0]), &env))
	if !strings.Contains(env.Text, "这一版正文改的是：二、新加 三。") {
		t.Fatalf("the letter does not name the changed clauses: %s", env.Text)
	}
}
