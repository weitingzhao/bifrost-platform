package lawstore_test

import (
	"errors"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// issuer is a thread writing issues for the first time (2026-11-25: the first
// load on PROD failed on the actor key; the write registers its thread).
var issuer = actor.Writer{Actor: "thread:7274b722-9792-4ba2-bd5c-2dd8aff76cb5", Token: "reporter"}

// Origin: 2026-11-25, ISSUE-104: the complaints a scan turned up need a place.
// An issue is recorded as a new version only when it changes, so the legislation
// line may post the whole list again; and once a law answers it, the reading
// counts what he said about it after the law went in force.
func TestOwnerIssueVersionsAndSaidAfterLaw(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	tr := "7274b722-9792-4ba2-bd5c-2dd8aff76cb5"
	law := time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	before, after := "11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"
	_, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", []lawstore.OwnerSaid{
		{MessageID: before, Transcript: tr, SaidAt: law.Add(-time.Hour), Text: "怎么又停了"},
		{MessageID: after, Transcript: tr, SaidAt: law.Add(time.Hour), Text: "又停了，要我叫醒"},
	})
	ok(t, err)
	issue := lawstore.OwnerIssue{Issue: "ISSUE-1", Title: "线程停下要 Owner 叫醒", Kinds: []string{"pain"}, Action: "enforce",
		Detail: "法已规定不等 Owner；缺唤醒机制", To: "plan", Status: "open", Evidence: []string{before, after},
		Quotes: []string{"怎么又停了"}, Times: 2, FirstAt: law.Add(-time.Hour), LastAt: law.Add(time.Hour), Round: 3}
	n, err := lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{issue})
	ok(t, err)
	if n != 1 {
		t.Fatalf("recorded %d, want 1", n)
	}
	// Positive control of the case above: posted again unchanged, nothing is recorded.
	if n, err = lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{issue}); err != nil || n != 0 {
		t.Fatalf("posted again: recorded %d, %v", n, err)
	}
	got, err := lawstore.OwnerIssues(ctx, w.rt)
	ok(t, err)
	if len(got) != 1 || got[0].Version != 1 || got[0].SaidAfterLaw != nil || got[0].By != issuer.Actor {
		t.Fatalf("read %+v", got)
	}
	// The law that answers it goes in force: one of the two messages came after.
	issue.Status, issue.LawRef, issue.LawInForceAt = "in_force", "LAW-6 三", &law
	if n, err = lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{issue}); err != nil || n != 1 {
		t.Fatalf("changed: recorded %d, %v", n, err)
	}
	got, err = lawstore.OwnerIssues(ctx, w.rt)
	ok(t, err)
	if len(got) != 1 || got[0].Version != 2 || got[0].SaidAfterLaw == nil || *got[0].SaidAfterLaw != 1 {
		t.Fatalf("after the law %+v", got)
	}
}

// Origin: same decision. What the store refuses: an issue with no evidence, an
// action outside the five ways and a conflict, and an issue in force without
// the time its law went in force.
func TestOwnerIssueRefusals(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	at := time.Date(2026, 11, 25, 0, 0, 0, 0, time.UTC)
	good := lawstore.OwnerIssue{Issue: "ISSUE-2", Title: "t", Kinds: []string{"need"}, Action: "law-new", Detail: "d", Status: "open",
		Evidence: []string{"11111111-1111-4111-8111-111111111111"}, Times: 1, FirstAt: at, LastAt: at}
	for name, change := range map[string]func(*lawstore.OwnerIssue){
		"no evidence":           func(m *lawstore.OwnerIssue) { m.Evidence = nil },
		"unknown action":        func(m *lawstore.OwnerIssue) { m.Action = "later" },
		"in force with no time": func(m *lawstore.OwnerIssue) { m.Status = "in_force" },
		"bad code":              func(m *lawstore.OwnerIssue) { m.Issue = "T-1" },
	} {
		m := good
		change(&m)
		if _, err := lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{m}); !errors.Is(err, eventlog.ErrInvalid) {
			t.Errorf("%s: %v, want invalid", name, err)
		}
	}
	// Positive control: the unchanged issue is recorded.
	if n, err := lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{good}); err != nil || n != 1 {
		t.Fatalf("good issue: %d, %v", n, err)
	}
}

// Origin: 2026-11-25, ISSUE-104: a place apart from the laws and the complaints
// that says whether the complaints under a law eased or ended. The verdict compares the rate before the law with
// the rate after; a law none of whose issues names a law time says so.
func TestLawEffects(t *testing.T) {
	t.Parallel()
	law := time.Date(2026, 11, 1, 0, 0, 0, 0, time.UTC)
	now := law.Add(28 * 24 * time.Hour)
	n := func(v int) *int { return &v }
	issue := func(code string, laws []string, times int, after *int, inForce *time.Time) lawstore.OwnerIssueRead {
		return lawstore.OwnerIssueRead{OwnerIssue: lawstore.OwnerIssue{Issue: code, Laws: laws, Times: times,
			FirstAt: law.Add(-28 * 24 * time.Hour), LawInForceAt: inForce}, SaidAfterLaw: after}
	}
	got := lawstore.LawEffects([]lawstore.OwnerIssueRead{
		issue("ISSUE-1", []string{"LAW-8"}, 40, n(0), &law),   // never again
		issue("ISSUE-2", []string{"LAW-6"}, 40, n(4), &law),   // 36 in 4 weeks, then 4: eased
		issue("ISSUE-3", []string{"LAW-6"}, 20, n(0), &law),   // shares LAW-6
		issue("ISSUE-4", []string{"LAW-14"}, 30, n(20), &law), // 10 then 20: not eased
		issue("ISSUE-5", []string{"ZONE-1"}, 5, nil, nil),     // no law time yet
	}, now)
	want := map[string]string{"LAW-6": "eased", "LAW-8": "not said again", "LAW-14": "not eased", "ZONE-1": "no law time"}
	// A law in force for two days is not judged yet, even if he said nothing since.
	early := lawstore.LawEffects([]lawstore.OwnerIssueRead{issue("ISSUE-6", []string{"LAW-2"}, 9, n(0), &law)}, law.Add(48*time.Hour))
	if len(early) != 1 || early[0].Verdict != "too early" {
		t.Fatalf("two days after the law: %+v", early)
	}
	if len(got) != len(want) {
		t.Fatalf("effects %+v", got)
	}
	for _, e := range got {
		if e.Verdict != want[e.Law] {
			t.Errorf("%s: %s, want %s (%+v)", e.Law, e.Verdict, want[e.Law], e)
		}
	}
	// LAW-6 sums its two issues and comes first (most said).
	if got[0].Law != "LAW-6" || got[0].Times != 60 || got[0].SaidAfter != 4 || len(got[0].Issues) != 2 {
		t.Fatalf("LAW-6 %+v", got[0])
	}
}

// LAW-20 五 (2026-12-01): after a lower layer is fixed for an issue that came back, the
// reading counts what he said after that fix, apart from what he said after the law.
func TestOwnerIssueSaidAfterLowerFix(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	tr := "7274b722-9792-4ba2-bd5c-2dd8aff76cb5"
	law := time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	fix := law.Add(24 * time.Hour)
	a, b := "33333333-3333-4333-8333-333333333333", "44444444-4444-4444-8444-444444444444"
	_, err := lawstore.RecordOwnerSaid(ctx, w.rt, "controller", []lawstore.OwnerSaid{
		{MessageID: a, Transcript: tr, SaidAt: law.Add(time.Hour), Text: "又停了"},
		{MessageID: b, Transcript: tr, SaidAt: fix.Add(time.Hour), Text: "还是停了"},
	})
	ok(t, err)
	issue := lawstore.OwnerIssue{Issue: "ISSUE-2", Title: "停下", Kinds: []string{"pain"}, Action: "enforce", Detail: "x",
		To: "plan", Status: "in_force", LawRef: "LAW-6 三", LawInForceAt: &law, Evidence: []string{a, b}, Times: 2,
		FirstAt: law.Add(time.Hour), LastAt: fix.Add(time.Hour), LowerFixedAt: &fix, LowerFix: "landing: doorbell hook"}
	_, err = lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{issue})
	ok(t, err)
	got, err := lawstore.OwnerIssues(ctx, w.rt)
	ok(t, err)
	var g *lawstore.OwnerIssueRead
	for i := range got {
		if got[i].Issue == "ISSUE-2" {
			g = &got[i]
		}
	}
	if g == nil || g.SaidAfterLaw == nil || *g.SaidAfterLaw != 2 || g.SaidAfterLowerFix == nil || *g.SaidAfterLowerFix != 1 {
		t.Fatalf("after the law 2 and after the fix 1, got %+v", g)
	}
	// Control for the case above: a fix time without saying what was fixed is refused.
	issue.Issue, issue.LowerFix = "ISSUE-3", ""
	if _, err := lawstore.RecordOwnerIssues(ctx, w.rt, issuer, []lawstore.OwnerIssue{issue}); err == nil {
		t.Fatal("lower_fixed_at without lower_fix must be refused")
	}
}
