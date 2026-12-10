package ledger

import (
	"bytes"
	"context"
	"errors"
	"io"
	"path"
	"reflect"
	"slices"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// A commit's release step: whether it takes effect by a release to STG and
// PROD, or once it is on main (it reaches the shared checkouts and the
// sessions, not an environment).
const (
	StepRelease = "release"
	StepNone    = "none"
	// StepPlatformImage is a release step whose PROD release names no infra
	// commit: the platform image's build files (platformImageAt).
	StepPlatformImage = "platform-image"
)

// The notes a commit on main gets beside "on main, not on PROD". A commit
// with no release step counts as live in the item's progress.
const (
	noteNoRelease      = "on main, no release step"
	noteStepNotRead    = "on main, release step not read"
	noteOnMainNotOnPRD = "on main, not on PROD"
	noteOnSTGNotOnPRD  = "on STG, not on PROD"
	// noteNamedNotFound is a commit the item names that the lineage holds
	// none of; it counts for nothing.
	noteNamedNotFound = "named, but the lineage holds no such commit (another repository, a wrong sha, or older than the window): it counts for nothing"
)

// governanceRepo is the repository whose governance files no release carries:
// agent-config/ (Skills, hooks, charters, ledgers' docs), scripts/, docs/ and
// the git hooks are read from the shared checkout at main. Its k8s/ manifests
// and the rest are inputs of the delivery pipelines (bifrost-deliver-stg,
// -prod, -platform take its revision). 2026-12-04 PROD: a Skill and a tech-debt
// commit read "on STG, not on PROD" waiting on a release that never carries
// them (task m_01M925T5JVCBCAGTX4G0ANM6FD).
const governanceRepo = "bifrost-trade-infra"

// tableRepos are the payload repositories whose config/domain-ownership.json
// only the platform reads, at their main (the map's scan); nothing they
// release carries it. bifrost-platform is not one: its own table is built
// into its image.
var tableRepos = []string{"bifrost-trade-core", "bifrost-trade-api", "bifrost-trade-worker", "bifrost-trade-frontend", "bifrost-research",
	"bifrost-platform-plugin", "bifrost-platform-plugin-market-data", "bifrost-platform-plugin-flex-query"}

const ownershipTable = "config/domain-ownership.json"

// stgAutoSynced are the infra paths an Argo application deploys to STG on
// its own from main and no PROD release carries: k8s/overlays/platform-stg/
// (bifrost-platform-stg, automated sync). A commit only there takes effect
// within minutes of landing and has no PROD step: 2026-12-05 10-cockpit/I2
// counted 17 such STG pins "on main, not on PROD" for ever. k8s/overlays/stg/
// is not one: bifrost-stg syncs by a release (bifrost-deliver-stg).
var stgAutoSynced = []string{"k8s/overlays/platform-stg/"}

// ReleaseStepOf is a commit's release step from the paths it changes: StepNone
// when every path of a governance repository's commit is a governance file or
// under a path Argo syncs to STG on its own, or when a tableRepos commit
// changes its ownership table alone; StepPlatformImage when the rest of its
// paths are the platform image's build files; StepRelease otherwise; ok false when its paths cannot settle it (none read,
// or the list may be cut short).
func ReleaseStepOf(repo string, files []string, truncated bool) (step string, ok bool) {
	if slices.Contains(tableRepos, repo) && !truncated && len(files) == 1 && files[0] == ownershipTable {
		return StepNone, true
	}
	if repo != governanceRepo {
		return StepRelease, true
	}
	if truncated || len(files) == 0 {
		return "", false
	}
	step = StepNone
	for _, f := range files {
		switch {
		case governanceFile(f) || underAny(f, stgAutoSynced):
		case strings.HasPrefix(f, platformDockerfiles):
			step = StepPlatformImage
		default:
			return StepRelease, true
		}
	}
	return step, true
}

// platformDockerfiles starts the paths of the files the platform's images
// are built from in the infra repository.
const platformDockerfiles = "k8s/cicd/docker/Dockerfile.platform-"

// platformImageAt is when a commit of the platform image's build files
// reached PROD; zero when it has not. bifrost-deliver-platform builds the
// image with it on STG; the PROD release takes that image as it is and its
// record names no infra commit (2026-12-10: bifrost-trade-infra@80b26c59
// read "on STG, not on PROD" for ever, 3-4-verify-release-ci/I18 11 of 12).
// So it is the first PROD release of a bifrost-platform commit that reached
// STG no earlier than it did: that image was built with it.
func platformImageAt(c Commit, commits []Commit) time.Time {
	var at time.Time
	if c.StgAt.IsZero() {
		return at
	}
	for _, p := range commits {
		if p.Repo != "bifrost-platform" || p.ProdAt.IsZero() || p.StgAt.Before(c.StgAt) || p.ProdAt.Before(p.StgAt) {
			continue
		}
		if at.IsZero() || p.ProdAt.Before(at) {
			at = p.ProdAt
		}
	}
	return at
}

// maxManifestCompare bounds how many manifests one commit's comparison reads
// (two reads each); a larger commit stays StepRelease.
const maxManifestCompare = 20

// ManifestsToCompare are the files of a governance repository's commit that
// keep it StepRelease by its paths, when every one of them is a YAML file
// under k8s/: if each holds the same documents before and after the commit
// (SameManifest), the commit changed only comments or layout and no release
// carries it. nil when the paths settle it (another repository, governance
// files only, a file that is not a k8s YAML, or more than maxManifestCompare).
// 2026-12-05: 0-foundation's comment-only k8s commits (0ddafb19, 75c4f2f4,
// 3e99bda8) read "on main, not on PROD" for ever.
func ManifestsToCompare(repo string, files []string, truncated bool) []string {
	if repo != governanceRepo || truncated {
		return nil
	}
	var out []string
	for _, f := range files {
		if governanceFile(f) || underAny(f, stgAutoSynced) {
			continue
		}
		if !strings.HasPrefix(f, "k8s/") || (path.Ext(f) != ".yaml" && path.Ext(f) != ".yml") {
			return nil
		}
		out = append(out, f)
	}
	if len(out) > maxManifestCompare {
		return nil
	}
	return out
}

// SameManifest reports whether two texts of a YAML file decode to the same
// documents, in order: comments, blank lines, quoting and indentation do not
// count; a comment-looking line inside a block scalar is data and does. A
// text that does not decode is not the same.
func SameManifest(before, after string) bool {
	a, errA := yamlDocs(before)
	b, errB := yamlDocs(after)
	return errA == nil && errB == nil && reflect.DeepEqual(a, b)
}

// ManifestFacts reads a commit's parents and a file at a ref (delivery.PolicyFacts).
type ManifestFacts interface {
	CommitParents(ctx context.Context, repo, sha string) ([]string, bool, error)
	FileAt(ctx context.Context, repo, ref, path string) (string, bool, error)
}

// SameManifests reports whether every file in paths holds the same YAML
// documents at sha as at its one parent: the commit changed only comments
// or layout there. No paths, a merge or root commit, or a file missing on
// either side is not the same; a failed read is an error, asked again later.
func SameManifests(ctx context.Context, facts ManifestFacts, repo, sha string, paths []string) (bool, error) {
	if len(paths) == 0 {
		return false, nil
	}
	parents, found, err := facts.CommitParents(ctx, repo, sha)
	if err != nil {
		return false, err
	}
	if !found || len(parents) != 1 {
		return false, nil
	}
	for _, p := range paths {
		before, okB, err := facts.FileAt(ctx, repo, parents[0], p)
		if err != nil {
			return false, err
		}
		after, okA, err := facts.FileAt(ctx, repo, sha, p)
		if err != nil {
			return false, err
		}
		if !okB || !okA || !SameManifest(before, after) {
			return false, nil
		}
	}
	return true, nil
}

func yamlDocs(text string) ([]any, error) {
	dec := yaml.NewDecoder(bytes.NewReader([]byte(text)))
	var docs []any
	for {
		var v any
		err := dec.Decode(&v)
		if errors.Is(err, io.EOF) {
			return docs, nil
		}
		if err != nil {
			return nil, err
		}
		if v != nil {
			docs = append(docs, v)
		}
	}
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
// not yet live commit of the governance repository or a tableRepos one that the item names and
// no release carries: such a commit takes effect on main and counts as live
// (2026-12-04, items of Skill and tech-debt commits read 0 of N on PROD for
// ever; task m_01M927XWEMEEKM03Y15ZTPT4TM), and ProdAt on one of the platform
// image's build files that reached PROD (platformImageAt). unread holds the refs whose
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
		if c.Repo != governanceRepo && !slices.Contains(tableRepos, c.Repo) || !c.Landed || !c.ProdAt.IsZero() || !c.AppliedAt.IsZero() || !names(e, c) {
			continue
		}
		step, err := rt.Evidence.ReleaseStep(ctx, c.Repo, c.SHA)
		switch {
		case err != nil || (step != StepNone && step != StepRelease && step != StepPlatformImage):
			unread[c.Repo+"@"+c.SHA] = true
		case step == StepNone:
			if out == nil {
				out = slices.Clone(commits)
			}
			out[i].NoRelease = true
		case step == StepPlatformImage:
			if at := platformImageAt(c, commits); !at.IsZero() {
				if out == nil {
					out = slices.Clone(commits)
				}
				out[i].ProdAt = at
			}
		}
	}
	if out == nil {
		out = commits
	}
	return out, unread
}
