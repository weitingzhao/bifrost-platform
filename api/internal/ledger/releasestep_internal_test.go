package ledger

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Origin 2026-12-04 PROD (task m_01M925T5JVCBCAGTX4G0ANM6FD): the 10-cockpit
// plan said a Skill commit and a tech-debt commit in bifrost-trade-infra were
// "on STG, not on PROD" waiting on a release, though no release carries
// agent-config/. A governance-only commit reads "on main, no release step"; a
// commit with a manifest still waits on a release (positive control); a
// commit whose paths are not read says so instead of guessing; another
// repository's commit is not asked about.
func TestCommitWithNoReleaseStep(t *testing.T) {
	files := map[string][]string{
		"skill":    {"agent-config/claude/skills/progress-blocks/SKILL.md"},
		"manifest": {"agent-config/TECH_DEBT.md", "k8s/overlays/stg/x.yaml"},
	}
	asked := 0
	rt := Routes{Evidence: Evidence{ReleaseStep: func(_ context.Context, repo, sha string) (string, error) {
		asked++
		f, ok := files[sha]
		if !ok {
			return "", errors.New("not read")
		}
		step, settled := ReleaseStepOf(repo, f, false)
		if !settled {
			return "", errors.New("not settled")
		}
		return step, nil
	}}}
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}
	commits := []Commit{
		{Repo: governanceRepo, SHA: "skill", Work: []string{"W-1"}, Landed: true},
		{Repo: governanceRepo, SHA: "manifest", Work: []string{"W-1"}, Landed: true},
		{Repo: governanceRepo, SHA: "gone", Work: []string{"W-1"}, Landed: true},
		{Repo: "bifrost-platform", SHA: "p", Work: []string{"W-1"}, Landed: true},
	}
	notes := map[string]string{}
	for _, x := range rt.state(context.Background(), e, commits).Evidence {
		notes[x.Ref] = x.Note
	}
	want := map[string]string{
		governanceRepo + "@skill":    noteNoRelease,
		governanceRepo + "@manifest": noteOnMainNotOnPRD,
		governanceRepo + "@gone":     noteStepNotRead,
		"bifrost-platform@p":         noteOnMainNotOnPRD,
	}
	for ref, n := range want {
		if notes[ref] != n {
			t.Errorf("%s: note %q, want %q", ref, notes[ref], n)
		}
	}
	if asked != 3 {
		t.Errorf("asked %d times, want 3 (the platform commit is not asked about)", asked)
	}
	st := rt.state(context.Background(), Entry{ID: "l/I2", Kind: KindItem, Work: []string{"W-2"}},
		[]Commit{{Repo: governanceRepo, SHA: "skill", Work: []string{"W-2"}, Landed: true}})
	if st.Status != StateOK || st.Progress == nil || st.Progress.Done != 1 {
		t.Errorf("governance-only item: %s %q %+v, want ok 1 of 1", st.Status, st.Reason, st.Progress)
	}
	st = rt.state(context.Background(), e, commits)
	if st.Status != StatePending || st.Progress.Done != 1 || st.Progress.Total != 4 {
		t.Errorf("mixed item: %s %q %+v, want pending 1 of 4", st.Status, st.Reason, st.Progress)
	}
	if commits[0].NoRelease {
		t.Error("the caller's commits were changed")
	}
	if _, ok := ReleaseStepOf(governanceRepo, []string{"agent-config/a.md"}, true); ok {
		t.Error("a list that may be cut short must not settle it")
	}
	if s, _ := ReleaseStepOf(governanceRepo, []string{"README.md", "scripts/x.sh"}, false); s != StepNone {
		t.Errorf("top-level note and a script: %q, want none", s)
	}
}

// Origin PROD 2026-12-05: 10-cockpit/I2 counted 17 infra commits that only
// move the STG ui-engine pin (k8s/overlays/platform-stg/, which Argo syncs
// from main on its own) "on main, not on PROD"; no PROD release ever carries
// them. Such a commit has no release step. Controls: the Trade STG overlay
// syncs by a release and keeps one; a commit that also touches the PROD
// overlay keeps one.
func TestSTGAutoSyncedCommitHasNoReleaseStep(t *testing.T) {
	cases := []struct {
		files []string
		want  string
	}{
		{[]string{"k8s/overlays/platform-stg/ui-engine.yaml"}, StepNone},
		{[]string{"k8s/overlays/platform-stg/ui-engine.yaml", "agent-config/TECH_DEBT.md"}, StepNone},
		{[]string{"k8s/overlays/stg/api.yaml"}, StepRelease},
		{[]string{"k8s/overlays/platform-stg/ui-engine.yaml", "k8s/overlays/platform-prod/ui-engine.yaml"}, StepRelease},
		{[]string{"k8s/overlays/platform-stgx/a.yaml"}, StepRelease},
	}
	for _, c := range cases {
		if got, ok := ReleaseStepOf(governanceRepo, c.files, false); !ok || got != c.want {
			t.Errorf("%v: %q ok=%v, want %q", c.files, got, ok, c.want)
		}
	}
}

// Origin PROD 2026-12-05 00:51 CT: the first read of 10-cockpit after a
// release took 16.2 s, one Gitea call per governance commit in turn. Within a
// page the release-step reads share its budget: a read not back by then
// leaves the commit "release step not read" and the page answers. Positive
// control: a read that answers at once marks the commit as before.
func TestReleaseStepReadsShareThePageBudget(t *testing.T) {
	slow := Routes{Evidence: Evidence{ReleaseStep: func(ctx context.Context, _, _ string) (string, error) {
		<-ctx.Done()
		return "", ctx.Err()
	}}}
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}
	var commits []Commit
	for _, sha := range []string{"a", "b", "c", "d", "e"} {
		commits = append(commits, Commit{Repo: governanceRepo, SHA: sha, Work: []string{"W-1"}, Landed: true})
	}
	ctx := slow.withReadingWait(httptest.NewRequest(http.MethodGet, "/", nil)).Context()
	start := time.Now()
	st := slow.state(ctx, e, commits)
	if took := time.Since(start); took > readingWait+time.Second {
		t.Fatalf("five slow reads took %s, want within the page budget", took)
	}
	for _, x := range st.Evidence {
		if x.Note != noteStepNotRead {
			t.Fatalf("%s: note %q, want %q", x.Ref, x.Note, noteStepNotRead)
		}
	}
	if !st.Unread {
		t.Fatal("an item whose release steps were not read is not marked unread")
	}
	fast := Routes{Evidence: Evidence{ReleaseStep: func(context.Context, string, string) (string, error) { return StepNone, nil }}}
	if st := fast.state(fast.withReadingWait(httptest.NewRequest(http.MethodGet, "/", nil)).Context(), e, commits); st.Status != StateOK || st.Unread {
		t.Fatalf("fast reads: %s %q, want ok", st.Status, st.Reason)
	}
}

// Origin PROD 2026-12-06 19:52 CT: after a restart, three governance-only
// infra commits an STG release had carried read "on STG, not on PROD" while
// their release steps were still being read, and 3-4-verify-release-ci/I19,
// I20, I21 fell from delivered to not delivered. A commit on STG whose step
// is not read is not read, like one on main.
func TestReleaseStepNotReadOnSTGIsUnread(t *testing.T) {
	failing := Routes{Evidence: Evidence{ReleaseStep: func(context.Context, string, string) (string, error) {
		return "", errors.New("gitea busy")
	}}}
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}
	stg := time.Date(2026, 12, 6, 1, 0, 0, 0, time.UTC)
	commits := []Commit{{Repo: governanceRepo, SHA: "a", At: stg.Add(-time.Hour), Work: []string{"W-1"}, Landed: true, StgAt: stg}}
	st := failing.state(context.Background(), e, commits)
	if !st.Unread || st.Evidence[0].Note != noteStepNotRead {
		t.Fatalf("on STG, step not read: unread %v note %q", st.Unread, st.Evidence[0].Note)
	}
	// Positive control: a step read as a release leaves it on STG and read.
	release := Routes{Evidence: Evidence{ReleaseStep: func(context.Context, string, string) (string, error) { return StepRelease, nil }}}
	if st := release.state(context.Background(), e, commits); st.Unread || st.Evidence[0].Note != noteOnSTGNotOnPRD {
		t.Fatalf("step read: unread %v note %q", st.Unread, st.Evidence[0].Note)
	}
}

// 2026-12-09: 0-foundation-decouple/I44's commits add one ownership table to
// each payload repository; two plugins' PROD is never read, so the item read
// unread and the whole project's percentages null (5-approvals/I56). Such a
// commit is live on main; one that changes anything else is not, and the
// platform's own table is not (negative controls).
func TestOwnershipTableHasNoReleaseStep(t *testing.T) {
	table := "config/domain-ownership.json"
	for _, c := range []struct {
		repo  string
		files []string
		cut   bool
		want  string
	}{
		{"bifrost-platform-plugin", []string{table}, false, StepNone},
		{"bifrost-trade-api", []string{table}, false, StepNone},
		{"bifrost-trade-api", []string{table, "src/main.py"}, false, StepRelease},
		{"bifrost-trade-api", []string{table}, true, StepRelease},
		{"bifrost-platform", []string{table}, false, StepRelease},
	} {
		if step, ok := ReleaseStepOf(c.repo, c.files, c.cut); !ok || step != c.want {
			t.Errorf("%s %v cut %v: %s %v, want %s", c.repo, c.files, c.cut, step, ok, c.want)
		}
	}
	rt := Routes{Evidence: Evidence{ReleaseStep: func(_ context.Context, repo, sha string) (string, error) {
		s, _ := ReleaseStepOf(repo, []string{table}, false)
		return s, nil
	}}}
	st := rt.state(context.Background(), Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}, []Commit{
		{Repo: "bifrost-platform-plugin", SHA: "t1", At: time.Now().Add(-time.Hour), Work: []string{"W-1"}, Landed: true, ReachUnknown: true},
	})
	if st.Unread || len(st.Evidence) != 1 || st.Evidence[0].Note != noteNoRelease {
		t.Fatalf("the table's commit: unread %v %+v", st.Unread, st.Evidence)
	}
}

// Origin 2026-12-10 (m_01M9GSF6QDTQ8SH8CBNGRKD7VC): bifrost-trade-infra
// 80b26c59 changes only the platform image's Dockerfiles; the PROD platform
// release promotes the image STG built and its record names no infra commit,
// so it read "on STG, not on PROD" for ever. It is on PROD with the first
// bifrost-platform commit that reached STG no earlier than it did.
func TestPlatformDockerfileReachesPRODWithTheImage(t *testing.T) {
	docker := []string{"k8s/cicd/docker/Dockerfile.platform-api-stg", "docs/x.md"}
	if s, ok := ReleaseStepOf(governanceRepo, docker, false); !ok || s != StepPlatformImage {
		t.Fatalf("step %s %v", s, ok)
	}
	for _, f := range []string{"k8s/cicd/docker/Dockerfile.api-stg", "k8s/base/a.yaml"} {
		if s, _ := ReleaseStepOf(governanceRepo, append([]string{f}, docker...), false); s != StepRelease {
			t.Errorf("with %s: %s", f, s)
		}
	}
	rt := Routes{Evidence: Evidence{ReleaseStep: func(context.Context, string, string) (string, error) { return StepPlatformImage, nil }}}
	t0 := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	h := func(n int) time.Time { return t0.Add(time.Duration(n) * time.Hour) }
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W-1"}}
	infra := Commit{Repo: governanceRepo, SHA: "d", At: t0, Work: []string{"W-1"}, Landed: true, StgAt: h(2)}
	for _, c := range []struct {
		name string
		p    Commit
		want time.Time
	}{
		{"same STG release", Commit{StgAt: h(2), ProdAt: h(4)}, h(4)},
		{"a later STG release", Commit{StgAt: h(3), ProdAt: h(5)}, h(5)},
		{"an image built before it, promoted after", Commit{StgAt: h(1), ProdAt: h(4)}, time.Time{}},
		{"not on PROD", Commit{StgAt: h(3)}, time.Time{}},
		{"no STG record", Commit{ProdAt: h(4)}, time.Time{}},
	} {
		c.p.Repo, c.p.SHA, c.p.Landed = "bifrost-platform", "p", true
		got, _ := rt.markReleaseStep(context.Background(), e, []Commit{infra, c.p})
		if !got[0].ProdAt.Equal(c.want) {
			t.Errorf("%s: %v, want %v", c.name, got[0].ProdAt, c.want)
		}
	}
	unreleased := infra
	unreleased.StgAt = time.Time{}
	if got, _ := rt.markReleaseStep(context.Background(), e, []Commit{unreleased, {Repo: "bifrost-platform", SHA: "p", StgAt: h(3), ProdAt: h(4)}}); !got[0].ProdAt.IsZero() {
		t.Error("not on STG, read on PROD")
	}
}
