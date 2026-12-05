package ledger

import (
	"context"
	"regexp"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// The ledger's PROD reach for two kinds of commit no release record carries
// (2026-12-05, 10-cockpit/I2 read 29 engine and 20 infra commits "on main,
// not on PROD" that PROD ran):
//
//   - a bifrost-trade-infra commit that changes only files under the source
//     path of an Argo application that deploys to PROD and syncs on its own,
//     and is an ancestor of (or is) the revision that application is synced
//     to: Argo applied it. Its reach time is its own time: Argo polls main
//     every few minutes, closer than the ledger reads.
//   - a bifrost-engine commit that is an ancestor of (or is) the engine
//     commit PROD's ui-engine image was built from. That commit is the one
//     the newest synced infra commit titled "platform-prod: ui-engine <sha>"
//     names (the pin's own message; the overlay pins the image by digest).
//     Its reach time is that infra commit's time.
//
// The Gitea reads (a commit's files, whether one commit is an ancestor of
// another) run in the background and fill caches; a read uses only what is
// cached, so a commit not settled yet keeps its reading. Nothing that
// cannot be read is marked live.

const (
	reachInfraRepo  = "bifrost-trade-infra"
	reachEngineRepo = "bifrost-engine"
	// reachReadsPerPass bounds the Gitea reads one background pass makes
	// (passes are 30 s apart; 事故 2026-12-05, Gitea overloaded by the
	// ledger's commit reads).
	reachReadsPerPass = 20
)

var enginePinSubject = regexp.MustCompile(`^platform-prod: ui-engine ([0-9a-f]{7,40})\b`)

// SyncedApp is an Argo application as the rules read it: whether it deploys
// to PROD and syncs on its own, the repository URL and path it deploys and
// the revision it is synced to.
type SyncedApp struct {
	Prod, AutomatedSync bool
	SourceRepo          string
	SourcePath          string
	Revision            string
}

// GitopsReach holds the caches and the readers.
type GitopsReach struct {
	apps     func(ctx context.Context) []SyncedApp
	files    func(ctx context.Context, repo, sha string) (files []string, truncated, found bool, err error)
	ancestor func(ctx context.Context, repo, older, newer string) (bool, error)

	mu    sync.Mutex
	known map[string][]string // repo@sha -> files (settled: a commit's files never change)
	anc   map[string]bool     // repo@older@newer -> answer
	live  map[string]bool     // infra repo@sha -> once an ancestor of a synced revision, always (main only moves on; an engine pin can move back, so engine answers are kept per pin)
	busy  atomic.Bool
	last  atomic.Int64 // unix seconds of the newest pass
}

// NewGitopsReach is a reach over the applications, a commit's files and the
// ancestry of two commits, as Gitea and Argo answer them.
func NewGitopsReach(apps func(context.Context) []SyncedApp,
	files func(context.Context, string, string) ([]string, bool, bool, error),
	ancestor func(context.Context, string, string, string) (bool, error)) *GitopsReach {
	return &GitopsReach{apps: apps, files: files, ancestor: ancestor,
		known: map[string][]string{}, anc: map[string]bool{}, live: map[string]bool{}}
}

// reachFacts is what one application of the rules reads: the PROD
// auto-synced applications of the infra repository and the cached answers.
type reachFacts struct {
	apps     []SyncedApp
	files    func(repo, sha string) ([]string, bool)
	ancestor func(repo, older, newer string) (answer, ok bool)
}

// applyGitopsReach sets ProdAt on the commits the two rules settle, only
// where it is still zero, and lists the reads it was missing (want) for the
// background to make, most useful first: the engine pins' and engine reads,
// then the newest infra commits (a pass reads only reachReadsPerPass of
// them; 2026-12-05 the newest pin sat behind 90 days of infra commits and
// no engine commit was settled). The input slice is changed in place.
func applyGitopsReach(commits []Commit, f reachFacts) []reachRead {
	all := applyGitopsRules(commits, f)
	seen := map[reachRead]bool{}
	var want []reachRead
	for _, r := range all {
		if !seen[r] {
			seen[r] = true
			want = append(want, r)
		}
	}
	first := map[string]bool{}
	at := map[string]time.Time{}
	for _, c := range commits {
		at[c.Repo+"@"+c.SHA] = c.At
		if c.Repo == reachEngineRepo || c.Repo == reachInfraRepo && enginePinSubject.MatchString(c.Subject) {
			first[c.Repo+"@"+c.SHA] = true
		}
	}
	sort.SliceStable(want, func(i, j int) bool {
		ki, kj := want[i].repo+"@"+want[i].sha, want[j].repo+"@"+want[j].sha
		if first[ki] != first[kj] {
			return first[ki]
		}
		return at[ki].After(at[kj])
	})
	return want
}

func applyGitopsRules(commits []Commit, f reachFacts) (want []reachRead) {
	var apps []SyncedApp
	for _, a := range f.apps {
		if a.Prod && a.AutomatedSync && a.Revision != "" && a.SourcePath != "" && repoOfURL(a.SourceRepo) == reachInfraRepo {
			apps = append(apps, a)
		}
	}
	if len(apps) == 0 {
		return nil
	}
	// The app whose path holds every file of an infra commit, if any.
	appOf := func(sha string) (SyncedApp, bool, bool) {
		files, ok := f.files(reachInfraRepo, sha)
		if !ok {
			want = append(want, reachRead{kind: "files", repo: reachInfraRepo, sha: sha})
			return SyncedApp{}, false, false
		}
		for _, a := range apps {
			prefix := strings.TrimSuffix(a.SourcePath, "/") + "/"
			all := len(files) > 0
			for _, p := range files {
				if !strings.HasPrefix(p, prefix) {
					all = false
					break
				}
			}
			if all {
				return a, true, true
			}
		}
		return SyncedApp{}, false, true
	}
	isSynced := func(sha string, a SyncedApp) bool {
		yes, ok := f.ancestor(reachInfraRepo, sha, a.Revision)
		if !ok {
			want = append(want, reachRead{kind: "ancestor", repo: reachInfraRepo, sha: sha, newer: a.Revision})
		}
		return ok && yes
	}

	// Rule 1: infra commits under an auto-synced PROD path.
	var pins []int
	for i := range commits {
		c := &commits[i]
		if c.Repo != reachInfraRepo || !c.Landed {
			continue
		}
		if enginePinSubject.MatchString(c.Subject) {
			pins = append(pins, i)
		}
		if !c.ProdAt.IsZero() || !c.AppliedAt.IsZero() {
			continue
		}
		a, under, read := appOf(c.SHA)
		if !read || !under {
			continue
		}
		if isSynced(c.SHA, a) {
			c.ProdAt = c.At
		}
	}

	// Rule 2: engine commits up to the newest synced pin.
	sort.SliceStable(pins, func(x, y int) bool { return commits[pins[x]].At.After(commits[pins[y]].At) })
	var pinAt time.Time
	pinned := ""
	for _, i := range pins {
		p := commits[i]
		a, under, read := appOf(p.SHA)
		if !read {
			return want // the newest pin is not settled yet: say nothing of engine commits
		}
		if !under || !isSynced(p.SHA, a) {
			continue
		}
		prefix := enginePinSubject.FindStringSubmatch(p.Subject)[1]
		for _, c := range commits {
			if c.Repo == reachEngineRepo && strings.HasPrefix(c.SHA, prefix) {
				pinned = c.SHA
				break
			}
		}
		pinAt = p.At
		break
	}
	if pinned == "" {
		return want
	}
	for i := range commits {
		c := &commits[i]
		if c.Repo != reachEngineRepo || !c.ProdAt.IsZero() {
			continue
		}
		yes, ok := f.ancestor(reachEngineRepo, c.SHA, pinned)
		if !ok {
			want = append(want, reachRead{kind: "ancestor", repo: reachEngineRepo, sha: c.SHA, newer: pinned})
			continue
		}
		if yes {
			c.ProdAt = pinAt
		}
	}
	return want
}

// reachRead is one Gitea read a rule was missing.
type reachRead struct{ kind, repo, sha, newer string }

// repoOfURL is the repository name of a clone URL (".../bifrost-trade-infra.git").
func repoOfURL(u string) string {
	u = strings.TrimSuffix(strings.TrimSuffix(u, "/"), ".git")
	if i := strings.LastIndex(u, "/"); i >= 0 {
		return u[i+1:]
	}
	return u
}

// Apply reads the applications now, applies the rules from the caches and
// starts a background pass for the reads still missing.
func (g *GitopsReach) Apply(ctx context.Context, commits []Commit) {
	if g == nil || g.apps == nil {
		return
	}
	actx, cancel := context.WithTimeout(ctx, 5*time.Second)
	apps := g.apps(actx)
	cancel()
	g.mu.Lock()
	want := applyGitopsReach(commits, reachFacts{
		apps: apps,
		files: func(repo, sha string) ([]string, bool) {
			fs, ok := g.known[repo+"@"+sha]
			return fs, ok
		},
		ancestor: func(repo, older, newer string) (bool, bool) {
			if repo == reachInfraRepo && g.live[repo+"@"+older] {
				return true, true
			}
			yes, ok := g.anc[repo+"@"+older+"@"+newer]
			return yes, ok
		},
	})
	g.mu.Unlock()
	if len(want) == 0 || g.files == nil || g.ancestor == nil {
		return
	}
	if time.Now().Unix()-g.last.Load() < 30 || !g.busy.CompareAndSwap(false, true) {
		return
	}
	g.last.Store(time.Now().Unix())
	safego.Go("ledger-gitops-reach", func() {
		defer g.busy.Store(false)
		bctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
		defer cancel()
		for n, r := range want {
			if n >= reachReadsPerPass || bctx.Err() != nil {
				return
			}
			switch r.kind {
			case "files":
				fs, truncated, found, err := g.files(bctx, r.repo, r.sha)
				if err != nil || !found {
					continue
				}
				if truncated {
					fs = append(fs, "\x00truncated") // never all under a path
				}
				g.mu.Lock()
				g.known[r.repo+"@"+r.sha] = fs
				g.mu.Unlock()
			case "ancestor":
				yes, err := g.ancestor(bctx, r.repo, r.sha, r.newer)
				if err != nil {
					continue
				}
				g.mu.Lock()
				g.anc[r.repo+"@"+r.sha+"@"+r.newer] = yes
				if yes && r.repo == reachInfraRepo {
					g.live[r.repo+"@"+r.sha] = true
				}
				g.mu.Unlock()
			}
		}
	})
}
