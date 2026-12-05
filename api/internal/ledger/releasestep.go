package ledger

import (
	"context"
	"path"
	"slices"
	"strings"
	"time"
)

// A commit's release step: whether it takes effect by a release to STG and
// PROD, or once it is on main (it reaches the shared checkouts and the
// sessions, not an environment).
const (
	StepRelease = "release"
	StepNone    = "none"
)

// The notes a commit on main gets beside "on main, not on PROD". A commit
// with no release step counts as live in the item's progress.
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

// stgAutoSynced are the infra paths an Argo application deploys to STG on
// its own from main and no PROD release carries: k8s/overlays/platform-stg/
// (bifrost-platform-stg, automated sync). A commit only there takes effect
// within minutes of landing and has no PROD step: 2026-12-05 10-cockpit/I2
// counted 17 such STG pins "on main, not on PROD" for ever. k8s/overlays/stg/
// is not one: bifrost-stg syncs by a release (bifrost-deliver-stg).
var stgAutoSynced = []string{"k8s/overlays/platform-stg/"}

// ReleaseStepOf is a commit's release step from the paths it changes: StepNone
// when every path of a governance repository's commit is a governance file or
// under a path Argo syncs to STG on its own, StepRelease otherwise; ok false when its paths cannot settle it (none read,
// or the list may be cut short).
func ReleaseStepOf(repo string, files []string, truncated bool) (step string, ok bool) {
	if repo != governanceRepo {
		return StepRelease, true
	}
	if truncated || len(files) == 0 {
		return "", false
	}
	for _, f := range files {
		if !governanceFile(f) && !underAny(f, stgAutoSynced) {
			return StepRelease, true
		}
	}
	return StepNone, true
}

func underAny(f string, prefixes []string) bool {
	for _, p := range prefixes {
		if strings.HasPrefix(f, p) {
			return true
		}
	}
	return false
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

// markReleaseStep returns the commits with NoRelease set on each landed,
// not yet live commit of the governance repository that the item names and
// no release carries: such a commit takes effect on main and counts as live
// (2026-12-04, items of Skill and tech-debt commits read 0 of N on PROD for
// ever; task m_01M927XWEMEEKM03Y15ZTPT4TM). unread holds the refs whose
// release step could not be read; they stay not live. The input is not
// changed.
func (rt Routes) markReleaseStep(ctx context.Context, e Entry, commits []Commit) ([]Commit, map[string]bool) {
	if rt.Evidence.ReleaseStep == nil {
		return commits, nil
	}
	// The page's budget bounds these reads as it bounds readings: a read not
	// back by then goes on filling the cache, and the commit reads "release
	// step not read" on this page (PROD 2026-12-05, 16 s first read).
	if at, set := ctx.Value(readingDeadlineKey{}).(time.Time); set {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, at)
		defer cancel()
	}
	var out []Commit
	unread := map[string]bool{}
	for i, c := range commits {
		if c.Repo != governanceRepo || !c.Landed || !c.ProdAt.IsZero() || !c.AppliedAt.IsZero() || !names(e, c) {
			continue
		}
		step, err := rt.Evidence.ReleaseStep(ctx, c.Repo, c.SHA)
		switch {
		case err != nil || (step != StepNone && step != StepRelease):
			unread[c.Repo+"@"+c.SHA] = true
		case step == StepNone:
			if out == nil {
				out = slices.Clone(commits)
			}
			out[i].NoRelease = true
		}
	}
	if out == nil {
		out = commits
	}
	return out, unread
}
