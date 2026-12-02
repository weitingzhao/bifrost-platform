package lawstore_test

import (
	"context"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// Origin: 2026-12-01, the Console's issue pages read each issue's stage; the
// read computes it once so the page and the legislation line say the same.
// An issue said again after its law (or after a later lower fix) is open
// again, archived or not; solved and dropped issues archive after 30 days.
func TestIssueStages(t *testing.T) {
	t.Parallel()
	day := 24 * time.Hour
	now := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	at := func(d int) *time.Time { t := now.Add(time.Duration(-d) * day); return &t }
	said := map[string]time.Time{"m-after": now.Add(-2 * day), "m-old": now.Add(-90 * day)}
	issue := func(code, action, status string, law, fix *time.Time, ev ...string) lawstore.OwnerIssueRead {
		return lawstore.OwnerIssueRead{OwnerIssue: lawstore.OwnerIssue{Issue: code, Action: action, Status: status,
			Evidence: ev, FirstAt: now.Add(-100 * day), LawInForceAt: law, LowerFixedAt: fix}, At: *at(40)}
	}
	got := []lawstore.OwnerIssueRead{
		issue("ISSUE-1", "law-new", "open", nil, nil, "m-old"),                     // no law: open
		issue("ISSUE-2", "enforce", "in_force", at(3), nil, "m-old"),               // law 3 days: watching
		issue("ISSUE-3", "enforce", "in_force", at(10), nil, "m-old"),              // law 10 days: solved, not archived
		issue("ISSUE-4", "enforce", "in_force", at(60), nil, "m-old"),              // law 60 days: solved 53 days, archived
		issue("ISSUE-5", "enforce", "in_force", at(60), nil, "m-old", "m-after"),   // said again 2 days ago: open
		issue("ISSUE-6", "enforce", "in_force", at(60), at(1), "m-old", "m-after"), // said, then a lower fix: watching
		issue("ISSUE-7", "drop", "dropped", nil, nil, "m-old"),                     // dropped 40 days: archived
		issue("ISSUE-8", "rule", "closed", nil, nil, "m-old"),                      // closed without a law: solved
	}
	lawstore.StageIssuesForTest(got, said, now)
	want := map[string]struct {
		stage    string
		archived bool
		since    time.Time
	}{
		"ISSUE-1": {"open", false, now.Add(-100 * day)},
		"ISSUE-2": {"watching", false, *at(3)},
		"ISSUE-3": {"solved", false, now.Add(-3 * day)},
		"ISSUE-4": {"solved", true, now.Add(-53 * day)},
		"ISSUE-5": {"open", false, now.Add(-2 * day)},
		"ISSUE-6": {"watching", false, *at(1)},
		"ISSUE-7": {"dropped", true, *at(40)},
		"ISSUE-8": {"solved", true, *at(40)},
	}
	for _, m := range got {
		w := want[m.Issue]
		if m.Stage != w.stage || m.Archived != w.archived || m.StageSince == nil || !m.StageSince.Equal(w.since) {
			t.Errorf("%s: stage %s archived %v since %v, want %+v", m.Issue, m.Stage, m.Archived, m.StageSince, w)
		}
	}
}

// Origin: same day, the Console's laws page filters by domain: a law's
// domains come from the newest citers index, and are null before there is one.
func TestLawDomainsFromCiters(t *testing.T) {
	t.Parallel()
	w := newWorld(t)
	lawsForText(t, w)
	none := func(context.Context, eventlog.DB, []string) (map[string]lawstore.LawPlan, error) {
		return map[string]lawstore.LawPlan{}, nil
	}
	domainsOf := func(code string) ([]string, string) {
		laws, err := lawstore.LawsView(ctx, w.rt, none)
		ok(t, err)
		for _, l := range laws {
			if l.Code == code {
				return l.Domains, l.DomainsAsOf
			}
		}
		t.Fatalf("%s not in the register", code)
		return nil, ""
	}
	if d, asOf := domainsOf("LAW-1"); d != nil || asOf != "" {
		t.Fatalf("before an index: %v %q, want null", d, asOf)
	}
	_, err := lawstore.RecordCiters(ctx, w.rt, actor.Writer{Actor: "controller"}, citersIndex(5))
	ok(t, err)
	d, asOf := domainsOf("LAW-1")
	if len(d) != 2 || d[0] != "audit" || d[1] != "plan" || asOf == "" {
		t.Fatalf("LAW-1's citing domains: %v %q, want [audit plan]", d, asOf)
	}
}
