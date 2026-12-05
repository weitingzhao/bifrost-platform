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
// The Gitea reads run in the background and fill caches; a read uses only
// what is cached, so a commit not settled yet keeps its reading. Nothing that
// cannot be read is marked live. Infra commits are settled by one list per
// application and synced revision (git log <revision> -- <path>, a few pages)
// rather than a read per commit: after a restart the per-commit reads, 20 a
// pass, took hours to reach a commit two days old (事故 2026-12-05).

const (
	reachInfraRepo  = "bifrost-trade-infra"
	reachEngineRepo = "bifrost-engine"
	// reachReadsPerPass bounds the Gitea reads one background pass makes
	// (passes are 30 s apart; 事故 2026-12-05, Gitea overloaded by the
	// ledger's commit reads). A path list counts as one read.
	reachReadsPerPass = 20
	// reachSince is how far back a path list walks: the lineage keeps 90 days.
	reachSince = 91 * 24 * time.Hour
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

// pathList is the commits a revision has that change a file under a path,
// each with the files it changes.
type pathList struct {
	rev     string
	commits map[string][]string
}

// GitopsReach holds the caches and the readers.
type GitopsReach struct {
	apps     func(ctx context.Context) []SyncedApp
	paths    func(ctx context.Context, repo, rev, path string, since time.Time) (map[string][]string, bool, error)
	ancestor func(ctx context.Context, repo, older, newer string) (bool, error)

	mu    sync.Mutex
	lists map[string]pathList // repo@path -> the list for the newest revision read
	anc   map[string]bool     // repo@older@newer -> answer
	busy  atomic.Bool
	last  atomic.Int64 // unix seconds of the newest pass
}

// NewGitopsReach is a reach over the applications, the commits a revision
// has under a path, and the ancestry of two commits, as Gitea and Argo
// answer them.
func NewGitopsReach(apps func(context.Context) []SyncedApp,
	paths func(context.Context, string, string, string, time.Time) (map[string][]string, bool, error),
	ancestor func(context.Context, string, string, string) (bool, error)) *GitopsReach {
	return &GitopsReach{apps: apps, paths: paths, ancestor: ancestor,
		lists: map[string]pathList{}, anc: map[string]bool{}}
}

// reachFacts is what one application of the rules reads: the PROD
// auto-synced applications of the infra repository and the cached answers.
type reachFacts struct {
	apps []SyncedApp
	// under is the commits app's synced revision has under its path, with
	// their files; ok is false until that list is read.
	under    func(app SyncedApp) (commits map[string][]string, ok bool)
	ancestor func(repo, older, newer string) (answer, ok bool)
}

// applyGitopsReach sets ProdAt on the commits the two rules settle, only
// where it is still zero, and lists the reads it was missing (want) for the
// background to make, most useful first: the path lists, then the engine
// reads, newest first. The input slice is changed in place.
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
	at := map[string]time.Time{}
	for _, c := range commits {
		at[c.Repo+"@"+c.SHA] = c.At
	}
	sort.SliceStable(want, func(i, j int) bool {
		if (want[i].kind == "path") != (want[j].kind == "path") {
			return want[i].kind == "path"
		}
		return at[want[i].repo+"@"+want[i].sha].After(at[want[j].repo+"@"+want[j].sha])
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
	// applied says whether an application's synced revision has the commit
	// and every file it changes is under that application's path; read is
	// false while a list it needs is not read yet.
	applied := func(sha string) (yes, read bool) {
		read = true
		for _, a := range apps {
			list, ok := f.under(a)
			if !ok {
				want = append(want, reachRead{kind: "path", repo: reachInfraRepo, sha: a.SourcePath, newer: a.Revision})
				read = false
				continue
			}
			files, in := list[sha]
			if !in || len(files) == 0 {
				continue
			}
			prefix := strings.TrimSuffix(a.SourcePath, "/") + "/"
			all := true
			for _, p := range files {
				if !strings.HasPrefix(p, prefix) {
					all = false
					break
				}
			}
			if all {
				return true, true
			}
		}
		return false, read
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
		if yes, _ := applied(mainSHA(*c)); yes {
			c.ProdAt = c.At
		}
	}

	// Rule 2: engine commits up to the newest synced pin.
	sort.SliceStable(pins, func(x, y int) bool { return commits[pins[x]].At.After(commits[pins[y]].At) })
	var pinAt time.Time
	pinned := ""
	for _, i := range pins {
		p := commits[i]
		yes, read := applied(mainSHA(p))
		if !read {
			return want // the newest pin is not settled yet: say nothing of engine commits
		}
		if !yes {
			continue
		}
		// The pinned engine commit as the lineage has it, else as the pin
		// names it: the lineage keeps only commits it can attribute, and a
		// pin of one it does not keep still pins every engine commit before
		// it (事故 2026-12-05, 12 engine commits read not on PROD after a pin
		// of an unkept commit). Gitea resolves a short sha.
		prefix := enginePinSubject.FindStringSubmatch(p.Subject)[1]
		pinned = prefix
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

// mainSHA is the main commit carrying c: its own, or the one the landing
// train rebased it to.
func mainSHA(c Commit) string {
	if c.LandedSHA != "" {
		return c.LandedSHA
	}
	return c.SHA
}

// reachRead is one Gitea read a rule was missing: a path list (sha holds the
// path, newer the revision) or an engine ancestry.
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
		under: func(a SyncedApp) (map[string][]string, bool) {
			l, ok := g.lists[reachInfraRepo+"@"+a.SourcePath]
			return l.commits, ok && l.rev == a.Revision
		},
		ancestor: func(repo, older, newer string) (bool, bool) {
			yes, ok := g.anc[repo+"@"+older+"@"+newer]
			return yes, ok
		},
	})
	g.mu.Unlock()
	if len(want) == 0 || g.paths == nil || g.ancestor == nil {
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
			case "path":
				list, _, err := g.paths(bctx, r.repo, r.newer, r.sha, time.Now().Add(-reachSince))
				if err != nil {
					continue
				}
				g.mu.Lock()
				g.lists[r.repo+"@"+r.sha] = pathList{rev: r.newer, commits: list}
				g.mu.Unlock()
			case "ancestor":
				yes, err := g.ancestor(bctx, r.repo, r.sha, r.newer)
				if err != nil {
					continue
				}
				g.mu.Lock()
				g.anc[r.repo+"@"+r.sha+"@"+r.newer] = yes
				g.mu.Unlock()
			}
		}
	})
}
