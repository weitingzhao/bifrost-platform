package ledger

import (
	"context"
	"errors"
	"testing"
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
