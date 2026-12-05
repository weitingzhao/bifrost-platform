package ledger

import (
	"context"
	"path"
	"strings"
)

// A commit's release step: whether it takes effect by a release to STG and
// PROD, or once it is on main (it reaches the shared checkouts and the
// sessions, not an environment).
const (
	StepRelease = "release"
	StepNone    = "none"
)

// The notes a commit on main gets beside "on main, not on PROD".
const (
	noteNoRelease      = "on main, no release step"
	noteStepNotRead    = "on main, release step not read"
	noteOnMainNotOnPRD = "on main, not on PROD"
)

// governanceRepo is the repository whose governance files no release carries:
// agent-config/ (Skills, hooks, charters, ledgers' docs), scripts/, docs/ and
// the git hooks are read from the shared checkout at main. Its k8s/ manifests
// and the rest are inputs of the delivery pipelines (bifrost-deliver-stg,
// -prod, -platform take its revision). 2026-12-04 PROD: a Skill and a tech-debt
// commit read "on STG, not on PROD" waiting on a release that never carries
// them (task m_01M925T5JVCBCAGTX4G0ANM6FD).
const governanceRepo = "bifrost-trade-infra"

// ReleaseStepOf is a commit's release step from the paths it changes: StepNone
// when every path of a governance repository's commit is a governance file,
// StepRelease otherwise; ok false when its paths cannot settle it (none read,
// or the list may be cut short).
func ReleaseStepOf(repo string, files []string, truncated bool) (step string, ok bool) {
	if repo != governanceRepo {
		return StepRelease, true
	}
	if truncated || len(files) == 0 {
		return "", false
	}
	for _, f := range files {
		if !governanceFile(f) {
			return StepRelease, true
		}
	}
	return StepNone, true
}

func governanceFile(f string) bool {
	for _, p := range []string{"agent-config/", "scripts/", "docs/", ".husky/"} {
		if strings.HasPrefix(f, p) {
			return true
		}
	}
	// Top-level notes (README.md, CLAUDE.md, AGENTS.md).
	return !strings.Contains(f, "/") && path.Ext(f) == ".md"
}

// markReleaseStep rewrites "on main, not on PROD" for a commit no release
// carries, and says so when its release step could not be read; other notes
// are left as they are.
func (rt Routes) markReleaseStep(ctx context.Context, ev []EvidenceRef) {
	if rt.Evidence.ReleaseStep == nil {
		return
	}
	for i, x := range ev {
		if x.Kind != "commit" || x.Note != noteOnMainNotOnPRD {
			continue
		}
		repo, sha, _ := strings.Cut(x.Ref, "@")
		if repo != governanceRepo {
			continue
		}
		switch step, err := rt.Evidence.ReleaseStep(ctx, repo, sha); {
		case err != nil || (step != StepNone && step != StepRelease):
			ev[i].Note = noteStepNotRead
		case step == StepNone:
			ev[i].Note = noteNoRelease
		}
	}
}
