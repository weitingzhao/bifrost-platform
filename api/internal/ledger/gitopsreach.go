package ledger

import (
	"context"
	"path"
	"regexp"
	"slices"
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

// reachPinRepos are the repositories PROD runs as images pinned by
// delivery, whose reach the ledger reads from what PROD runs (rule 3).
var reachPinRepos = []string{"bifrost-research", "bifrost-platform-plugin", "bifrost-platform-plugin-market-data", "bifrost-platform-plugin-flex-query"}

// reachRunningTTL is how long a read of what PROD runs is used before the
// background reads it again.
const reachRunningTTL = 2 * time.Minute

// ProdRunning is what PROD runs of a repository as delivery answers it:
// the commit and since when (zero when delivery cannot say since when), or
// Known false when delivery cannot say the commit.
type ProdRunning struct {
	Commit string
	At     time.Time
	Known  bool
}

type runningRead struct {
	ProdRunning
	readAt time.Time
}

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
	// complete says the list reached as far back as the lineage keeps: a
	// commit it lacks is not one the revision has.
	complete bool
}

// GitopsReach holds the caches and the readers.
type GitopsReach struct {
	apps     func(ctx context.Context) []SyncedApp
	paths    func(ctx context.Context, repo, rev, path string, since time.Time) (map[string][]string, bool, error)
	ancestor func(ctx context.Context, repo, older, newer string) (bool, error)

	// file reads a file at a revision (the overlay's kustomization.yaml);
	// nil until Files sets it, and then only the source path counts.
	file func(ctx context.Context, repo, ref, path string) (string, bool, error)

	// running reads what PROD runs of a repository (delivery's released
	// read); nil until Running sets it, and then rule 3 is off.
	running func(ctx context.Context, repo string) (ProdRunning, error)

	mu    sync.Mutex
	runs  map[string]runningRead // repo -> what PROD runs
	lists map[string]pathList    // repo@path -> the list for the newest revision read
	bases map[string]appBases    // repo@source path -> the dirs its kustomization names
	anc   map[string]bool        // repo@older@newer -> answer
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
		lists: map[string]pathList{}, anc: map[string]bool{}, bases: map[string]appBases{}, runs: map[string]runningRead{}}
}

// Running lets the reach read what PROD runs of the pinned repositories
// (rule 3: research and plugin commits reach PROD in the image PROD runs;
// 5-approvals/I13, decision m_01M94XJTJCNMCERGYZN4PHZ51A).
func (g *GitopsReach) Running(running func(ctx context.Context, repo string) (ProdRunning, error)) {
	if g != nil {
		g.running = running
	}
}

// Files lets the reach read an application's kustomization.yaml, so the
// directories it builds from (../../base-platform, ../../components/...)
// count as the application's own (2026-12-05, Foundation's I6 and I23:
// infra commits under k8s/base-platform/ and commits changing both
// platform overlays read "not on PROD" after Argo applied them).
func (g *GitopsReach) Files(file func(ctx context.Context, repo, ref, path string) (string, bool, error)) {
	if g != nil {
		g.file = file
	}
}

// appBases is the directories an application's kustomization names, as
// read at a revision.
type appBases struct {
	rev  string
	dirs []string
}

var kustomizeRef = regexp.MustCompile(`^\s*-\s*((?:\.\./)+[A-Za-z0-9._/-]+?)/?\s*$`)

// kustomizeDirs is the directories a kustomization.yaml at dir names by a
// relative path that leaves dir (resources, components, bases), cleaned and
// relative to the repository root. One level: a base's own references are
// not followed.
func kustomizeDirs(dir, body string) []string {
	var out []string
	for _, line := range strings.Split(body, "\n") {
		m := kustomizeRef.FindStringSubmatch(line)
		if m == nil {
			continue
		}
		p := path.Clean(path.Join(dir, m[1]))
		if p == "." || strings.HasPrefix(p, "..") || slices.Contains(out, p) {
			continue
		}
		out = append(out, p)
	}
	return out
}

// reachFacts is what one application of the rules reads: the PROD
// auto-synced applications of the infra repository and the cached answers.
type reachFacts struct {
	apps []SyncedApp
	// under is the commits rev has under dir, with their files; ok is
	// false until that list is read.
	under func(dir, rev string) (commits map[string][]string, ok bool)
	// bases is the directories app's kustomization names besides its path;
	// ok is false until read (or when files cannot be read: then nil, true).
	bases    func(app SyncedApp) (dirs []string, ok bool)
	ancestor func(repo, older, newer string) (answer, ok bool)
	// prodRuns is what PROD runs of a pinned repository; ok is false until
	// read (or when rule 3 is off: then the commits are left as they are).
	prodRuns func(repo string) (run ProdRunning, ok bool)
	// applies are the apply_manifest runs that succeeded (rule 4);
	// appliedUnder is the commits rev has under an applied path, with their
	// files, ok false until that list is read.
	applies      []ManifestApply
	appliedUnder func(path, rev string) (commits map[string][]string, ok bool)
}

// ManifestApply is an apply_manifest run that succeeded: the path it applied
// (a file or a directory of k8s manifests), the main commit its plan was made
// at (as the run names it, a short sha), when the plan was made and when the
// apply ran.
type ManifestApply struct {
	Path, Rev string
	PlanAt    time.Time
	At        time.Time
	Run       string
}

// applyGitopsReach sets ProdAt on the commits the two rules settle, only
// where it is still zero, and lists the reads it was missing (want) for the
// background to make, most useful first: the path lists, then the engine
// reads, newest first. The input slice is changed in place.
func applyGitopsReach(commits []Commit, f reachFacts) []reachRead {
	all := append(applyGitopsRules(commits, f), applyPinRunning(commits, f)...)
	all = append(all, applyManifestApplies(commits, f)...)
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
		if wi, wj := want[i].kind != "ancestor", want[j].kind != "ancestor"; wi != wj {
			return wi
		}
		return at[want[i].repo+"@"+want[i].sha].After(at[want[j].repo+"@"+want[j].sha])
	})
	return want
}

func applyGitopsRules(commits []Commit, f reachFacts) (want []reachRead) {
	var apps []SyncedApp
	var auto []string // every path an infra application syncs on its own, any environment
	for _, a := range f.apps {
		if !a.AutomatedSync || a.SourcePath == "" || repoOfURL(a.SourceRepo) != reachInfraRepo {
			continue
		}
		auto = append(auto, a.SourcePath)
		if a.Prod && a.Revision != "" {
			apps = append(apps, a)
		}
	}
	if len(apps) == 0 {
		return nil
	}
	under := func(p string, dirs []string) bool {
		for _, d := range dirs {
			if strings.HasPrefix(p, strings.TrimSuffix(d, "/")+"/") {
				return true
			}
		}
		return false
	}
	// applied says whether an application's synced revision has the commit
	// under a directory it builds from (its path or a directory its
	// kustomization names) and every file the commit changes is under one
	// of those or under a path another application syncs on its own (a
	// commit changing the PROD and STG overlays together); read is false
	// while a list it needs is not read yet.
	applied := func(sha string) (yes, read bool) {
		read = true
		for _, a := range apps {
			dirs := []string{a.SourcePath}
			if b, ok := f.bases(a); ok {
				dirs = append(dirs, b...)
			} else {
				want = append(want, reachRead{kind: "kustomize", repo: reachInfraRepo, sha: a.SourcePath, newer: a.Revision})
				read = false
			}
			var files []string
			for _, d := range dirs {
				list, ok := f.under(d, a.Revision)
				if !ok {
					want = append(want, reachRead{kind: "path", repo: reachInfraRepo, sha: d, newer: a.Revision})
					read = false
					continue
				}
				if fs := list[sha]; len(fs) > 0 {
					files = fs
				}
			}
			if len(files) == 0 {
				continue
			}
			allowed := append(append([]string{}, dirs...), auto...)
			all := true
			for _, p := range files {
				if !under(p, allowed) {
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
		if yes, read := applied(mainSHA(*c)); yes {
			c.ProdAt = c.At
		} else if !read {
			c.ReachUnknown = true // its lists are still being read (after a restart)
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
			// The newest pin is not settled yet: engine commits read unread,
			// not "not on PROD" (PROD 2026-12-06 after the 17:33 CT release).
			for j := range commits {
				if c := &commits[j]; c.Repo == reachEngineRepo && c.Landed && c.ProdAt.IsZero() {
					c.ReachUnknown = true
				}
			}
			return want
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
			c.ReachUnknown = c.Landed
			continue
		}
		if yes {
			c.ProdAt = pinAt
		}
	}
	return want
}

// applyPinRunning is rule 3: a landed commit of a pinned repository (research,
// the plugins) reached PROD when it is, or is an ancestor of, the commit PROD
// runs of that repository, at the time delivery says PROD began to run it,
// else at the commit's own time, as rule 1: a time that moves with each read
// made an item's delivery depend on which of two repositories was read last
// (事故 2026-12-09, 11-station/I93 flipped between delivered and not). When delivery cannot say what PROD runs, the
// commit is marked ReachUnknown rather than left reading "not on PROD".
func applyPinRunning(commits []Commit, f reachFacts) (want []reachRead) {
	if f.prodRuns == nil {
		return nil
	}
	for i := range commits {
		c := &commits[i]
		if !slices.Contains(reachPinRepos, c.Repo) || !c.Landed || !c.ProdAt.IsZero() || !c.AppliedAt.IsZero() || c.NoRelease {
			continue
		}
		run, ok := f.prodRuns(c.Repo)
		if !ok {
			want = append(want, reachRead{kind: "running", repo: c.Repo})
			c.ReachUnknown = true
			continue
		}
		if !run.Known || run.Commit == "" {
			c.ReachUnknown = true
			continue
		}
		sha := mainSHA(*c)
		yes := sha == run.Commit
		if !yes {
			var read bool
			if yes, read = f.ancestor(c.Repo, sha, run.Commit); !read {
				want = append(want, reachRead{kind: "ancestor", repo: c.Repo, sha: sha, newer: run.Commit})
				c.ReachUnknown = true
				continue
			}
		}
		if yes {
			c.ProdAt = run.At
			if run.At.IsZero() {
				c.ProdAt = c.At
			}
		}
	}
	return want
}

// applyManifestApplies is rule 4: a landed infra commit took effect by
// apply_manifest when every file it changes is under a path an apply
// applied, from a plan whose commit has it: the newest successful apply of
// that path is read by the list of commits its plan commit has under the
// path, so a later rollback plan (which lacks the commit) undoes it. Its
// AppliedAt is, for each file, the first apply of a covering path planned
// after the commit's time (the newest apply when none is), and the latest
// of those over its files. Governance files and paths Argo syncs to STG on
// its own need no apply. A plan names main's head, not the commit, so the
// exact-sha match alone left every earlier commit of an applied file "on
// STG, not on PROD" for ever (2026-12-06, 10-cockpit/I23: infra 54179c9d
// applied by plan 2948f6fb, 632ac6ff by plan a67379d7; task
// m_01M971ZK6HSXW5BEJPY3CZ15PP). While a list is not read the commits it
// could settle read unknown, not "not on PROD".
func applyManifestApplies(commits []Commit, f reachFacts) (want []reachRead) {
	if len(f.applies) == 0 || f.appliedUnder == nil {
		return nil
	}
	byPath := map[string][]ManifestApply{}
	for _, a := range f.applies {
		if a.Path == "" || a.Rev == "" {
			continue
		}
		byPath[a.Path] = append(byPath[a.Path], a)
	}
	paths := make([]string, 0, len(byPath))
	for p, as := range byPath {
		sort.SliceStable(as, func(i, j int) bool { return as[i].At.Before(as[j].At) })
		paths = append(paths, p)
	}
	sort.Strings(paths)
	lists := map[string]map[string][]string{}
	unread := false
	for _, p := range paths {
		newest := byPath[p][len(byPath[p])-1]
		l, ok := f.appliedUnder(p, newest.Rev)
		if !ok {
			want = append(want, reachRead{kind: "applypath", repo: reachInfraRepo, sha: p, newer: newest.Rev})
			unread = true
			continue
		}
		lists[p] = l
	}
	within := func(file, p string) bool {
		p = strings.TrimSuffix(p, "/")
		return file == p || strings.HasPrefix(file, p+"/")
	}
	for i := range commits {
		c := &commits[i]
		if c.Repo != reachInfraRepo || !c.Landed || !c.ProdAt.IsZero() || !c.AppliedAt.IsZero() || c.NoRelease {
			continue
		}
		sha := mainSHA(*c)
		var files []string
		covered := map[string]ManifestApply{}
		for _, p := range paths {
			fs, in := lists[p][sha]
			if !in {
				continue
			}
			files = fs
			at := byPath[p][len(byPath[p])-1]
			for _, a := range byPath[p] {
				if !a.PlanAt.Before(c.At) {
					at = a
					break
				}
			}
			for _, file := range fs {
				if !within(file, p) {
					continue
				}
				if prev, ok := covered[file]; !ok || at.At.Before(prev.At) {
					covered[file] = at
				}
			}
		}
		if len(files) == 0 {
			if unread {
				c.ReachUnknown = true
			}
			continue
		}
		var last ManifestApply
		all := true
		for _, file := range files {
			a, ok := covered[file]
			switch {
			case ok:
				if a.At.After(last.At) {
					last = a
				}
			case governanceFile(file) || underAny(file, stgAutoSynced):
			default:
				all = false
			}
		}
		switch {
		case all && !last.At.IsZero():
			c.AppliedAt, c.ApplyRun = last.At, last.Run
		case unread:
			c.ReachUnknown = true
		}
	}
	return want
}

// infraApplies is the applies planned at a commit of the infra repository:
// an apply record names its commit and not the repository, and a plugin's
// manifests are applied from its own. One whose commit the lineage has in
// another repository and not in infra is left out: infra's list at that
// commit can never be read, which kept every infra commit no path settles
// unread (事故 2026-12-09, market-data c6be3fb1 applied under k8s/base).
func infraApplies(commits []Commit, applies []ManifestApply) []ManifestApply {
	elsewhere := map[string]bool{} // rev -> true in another repository, false in infra
	for _, a := range applies {
		if _, seen := elsewhere[a.Rev]; seen || a.Rev == "" {
			continue
		}
		for _, c := range commits {
			if !strings.HasPrefix(c.SHA, a.Rev) && !strings.HasPrefix(mainSHA(c), a.Rev) {
				continue
			}
			elsewhere[a.Rev] = c.Repo != reachInfraRepo
			if c.Repo == reachInfraRepo {
				break
			}
		}
	}
	var out []ManifestApply
	for _, a := range applies {
		if !elsewhere[a.Rev] {
			out = append(out, a)
		}
	}
	return out
}

// historyKey is the cache key of a repository's own history at the revision
// PROD runs.
func historyKey(repo string) string { return repo + "@history:" }

// isAncestor answers from the caches (callers hold g.mu) whether older is in
// newer's history: from the history list of newer, one read for every commit
// of the repository, else from a read of the pair. After a restart the pairs
// alone, 20 a pass, kept 148 commits unread and the percentages null for
// minutes after each release (2026-12-09, 5-approvals/I57).
func (g *GitopsReach) isAncestor(repo, older, newer string) (yes, ok bool) {
	if l := g.lists[historyKey(repo)]; l.rev != "" && l.rev == newer {
		if _, in := l.commits[older]; in {
			return true, true
		}
		if l.complete {
			return false, true
		}
	}
	yes, ok = g.anc[repo+"@"+older+"@"+newer]
	return yes, ok
}

// prodRuns answers rule 3 from the cache (callers hold g.mu); nil when the
// reach has no running reader.
func (g *GitopsReach) prodRuns() func(repo string) (ProdRunning, bool) {
	if g.running == nil {
		return nil
	}
	return func(repo string) (ProdRunning, bool) {
		r, ok := g.runs[repo]
		return r.ProdRunning, ok
	}
}

// mainSHA is the main commit carrying c: its own, or the one the landing
// train rebased it to.
func mainSHA(c Commit) string {
	if c.LandedSHA != "" {
		return c.LandedSHA
	}
	return c.SHA
}

// applyListKey keeps an applied path's list apart from an application's
// list of the same path: they are read at different revisions.
const applyListKey = "apply:"

// reachRead is one Gitea read a rule was missing: a path list or an
// application's kustomization (sha holds the path, newer the revision) or an
// engine ancestry.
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
	g.ApplyWith(ctx, commits, nil)
}

// ApplyWith is Apply with the apply_manifest runs that succeeded (rule 4).
func (g *GitopsReach) ApplyWith(ctx context.Context, commits []Commit, applies []ManifestApply) {
	if g == nil || g.apps == nil {
		return
	}
	applies = infraApplies(commits, applies)
	actx, cancel := context.WithTimeout(ctx, 5*time.Second)
	apps := g.apps(actx)
	cancel()
	g.mu.Lock()
	want := applyGitopsReach(commits, reachFacts{
		apps: apps,
		under: func(dir, rev string) (map[string][]string, bool) {
			l, ok := g.lists[reachInfraRepo+"@"+dir]
			return l.commits, ok && l.rev == rev
		},
		bases: func(a SyncedApp) ([]string, bool) {
			if g.file == nil {
				return nil, true
			}
			b, ok := g.bases[reachInfraRepo+"@"+a.SourcePath]
			return b.dirs, ok && b.rev == a.Revision
		},
		ancestor: g.isAncestor,
		prodRuns: g.prodRuns(),
		applies:  applies,
		appliedUnder: func(p, rev string) (map[string][]string, bool) {
			l, ok := g.lists[reachInfraRepo+"@"+applyListKey+p]
			return l.commits, ok && l.rev == rev
		},
	})
	g.mu.Unlock()
	g.mu.Lock()
	for _, repo := range reachPinRepos {
		if r, ok := g.runs[repo]; g.running != nil && ok && time.Since(r.readAt) > reachRunningTTL {
			want = append(want, reachRead{kind: "running", repo: repo})
		}
	}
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
		listed := map[string]bool{} // repo@revision whose history this pass tried to list
		n := 0
		for _, r := range want {
			if r.kind == "ancestor" && !listed[r.repo+"@"+r.newer] && n < reachReadsPerPass {
				listed[r.repo+"@"+r.newer] = true
				g.mu.Lock()
				have := g.lists[historyKey(r.repo)].rev == r.newer
				g.mu.Unlock()
				if !have {
					n++
					if list, complete, err := g.paths(bctx, r.repo, r.newer, "", time.Now().Add(-reachSince)); err == nil {
						g.mu.Lock()
						g.lists[historyKey(r.repo)] = pathList{rev: r.newer, commits: list, complete: complete}
						g.mu.Unlock()
					}
				}
			}
			if r.kind == "ancestor" {
				g.mu.Lock()
				_, known := g.isAncestor(r.repo, r.sha, r.newer)
				g.mu.Unlock()
				if known {
					continue
				}
			}
			if n >= reachReadsPerPass || bctx.Err() != nil {
				return
			}
			n++
			switch r.kind {
			case "path", "applypath":
				list, _, err := g.paths(bctx, r.repo, r.newer, r.sha, time.Now().Add(-reachSince))
				if err != nil {
					continue
				}
				key := r.repo + "@" + r.sha
				if r.kind == "applypath" {
					key = r.repo + "@" + applyListKey + r.sha
				}
				g.mu.Lock()
				g.lists[key] = pathList{rev: r.newer, commits: list}
				g.mu.Unlock()
			case "kustomize":
				body, found, err := g.file(bctx, r.repo, r.newer, strings.TrimSuffix(r.sha, "/")+"/kustomization.yaml")
				if err != nil {
					continue
				}
				var dirs []string
				if found {
					dirs = kustomizeDirs(strings.TrimSuffix(r.sha, "/"), body)
				}
				g.mu.Lock()
				g.bases[r.repo+"@"+r.sha] = appBases{rev: r.newer, dirs: dirs}
				g.mu.Unlock()
			case "running":
				if g.running == nil {
					continue
				}
				run, err := g.running(bctx, r.repo)
				if err != nil {
					continue
				}
				g.mu.Lock()
				g.runs[r.repo] = runningRead{ProdRunning: run, readAt: time.Now()}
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

// ReachState is a reach's caches and applications as one read saw them, for
// a snapshot (snapshot.go): lists and bases by their cache keys, ancestry by
// repo@older@newer, runs by repository. Files and Running say whether the
// reach had those readers.
type ReachState struct {
	Apps    []SyncedApp            `json:"apps"`
	Lists   map[string]ReachList   `json:"lists"`
	Bases   map[string]ReachList   `json:"bases"`
	Anc     map[string]bool        `json:"anc"`
	Runs    map[string]ProdRunning `json:"runs"`
	Files   bool                   `json:"files"`
	Running bool                   `json:"running"`
}

// ReachList is a cached list (commits) or kustomization's dirs (Dirs) as
// read at Rev.
type ReachList struct {
	Rev     string              `json:"rev"`
	Commits map[string][]string `json:"commits,omitempty"`
	Dirs    []string            `json:"dirs,omitempty"`
	// Complete is pathList.complete.
	Complete bool `json:"complete,omitempty"`
}

// Export is the reach's applications now and its caches.
func (g *GitopsReach) Export(ctx context.Context) ReachState {
	s := ReachState{Lists: map[string]ReachList{}, Bases: map[string]ReachList{}, Anc: map[string]bool{}, Runs: map[string]ProdRunning{}}
	if g == nil {
		return s
	}
	if g.apps != nil {
		actx, cancel := context.WithTimeout(ctx, 5*time.Second)
		s.Apps = g.apps(actx)
		cancel()
	}
	g.mu.Lock()
	defer g.mu.Unlock()
	for k, l := range g.lists {
		s.Lists[k] = ReachList{Rev: l.rev, Commits: l.commits, Complete: l.complete}
	}
	for k, b := range g.bases {
		s.Bases[k] = ReachList{Rev: b.rev, Dirs: b.dirs}
	}
	for k, v := range g.anc {
		s.Anc[k] = v
	}
	for k, r := range g.runs {
		s.Runs[k] = r.ProdRunning
	}
	s.Files, s.Running = g.file != nil, g.running != nil
	return s
}

// ReachFrom is a reach that answers from a ReachState and reads nothing
// more: a read its caches lack stays missing (the commit reads not read).
// A nil state is a reach with no application (nothing applied).
func ReachFrom(s *ReachState) *GitopsReach {
	if s == nil {
		return nil
	}
	apps := s.Apps
	g := NewGitopsReach(func(context.Context) []SyncedApp { return apps }, nil, nil)
	for k, l := range s.Lists {
		g.lists[k] = pathList{rev: l.Rev, commits: l.Commits, complete: l.Complete}
	}
	for k, b := range s.Bases {
		g.bases[k] = appBases{rev: b.Rev, dirs: b.Dirs}
	}
	for k, v := range s.Anc {
		g.anc[k] = v
	}
	if s.Files {
		g.file = func(context.Context, string, string, string) (string, bool, error) {
			return "", false, errNotInSnapshot
		}
	}
	if s.Running {
		g.running = func(context.Context, string) (ProdRunning, error) { return ProdRunning{}, errNotInSnapshot }
		for k, r := range s.Runs {
			g.runs[k] = runningRead{ProdRunning: r, readAt: time.Now()}
		}
	}
	return g
}
