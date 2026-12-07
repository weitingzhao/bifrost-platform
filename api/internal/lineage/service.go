package lineage

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

const (
	defaultDays = 14
	maxDays     = 90
	// mainMaxPages bounds a default-branch walk: 10,000 commits, so the
	// window (at most 90 days) ends it first; a cached walk then reads only
	// what moved (walkcache). At 40 pages infra's main (2,767 commits since
	// 10-11) was cut and its older branch commits read as not landed
	// (5-approvals, 2026-12-06).
	mainMaxPages    = 200
	branchMaxPages  = 4
	repoConcurrency = 4
	// branchConcurrency is how many branch walks of one repository run at once.
	branchConcurrency = 8
	buildTimeout      = 90 * time.Second
)

// Service builds lineage from the Gitea mirror.
type Service struct {
	access   AccessFunc
	releases ReleasesFunc
	client   *http.Client
	now      func() time.Time
	// clock is wall time for the mirror sync (now may be pinned in tests).
	clock        func() time.Time
	mirrors      mirrorThrottle
	mirrorEvery  time.Duration
	mirrorSettle time.Duration
	mirrorPoll   time.Duration
	// lastRels are the release records last read whole: release records
	// only grow, so when a read fails reach is annotated from these rather
	// than dropped (事故 2026-12-05: Gitea timed out, every commit lost its
	// Reached and the ledger read everything on PROD as not on PROD).
	relsMu   sync.Mutex
	lastRels []Release
	// walks keeps commit walks between builds (walkcache.go).
	walks *walkCache
}

func NewService(access AccessFunc) *Service {
	return &Service{
		access: access,
		client: &http.Client{Timeout: 15 * time.Second},
		now:    func() time.Time { return time.Now().UTC() },
		clock:  time.Now,

		mirrorEvery:  mirrorEvery,
		mirrorSettle: mirrorSettle,
		mirrorPoll:   mirrorPoll,
		walks:        newWalkCache(),
	}
}

type repoScan struct {
	repo string
	def  string
	// agent: a repository of the agent organization. Its main is the main of
	// the delivery repository of the same name, only to tell whether a branch
	// commit landed; its own commits are its branches'.
	agent bool
	// agentsHere: agent branches are pushed to this delivery repository
	// itself (AGENTRT_GIT_ORG is the delivery organization, once Gitea is
	// the primary): its agent/<task>/a<n> branches are read as agent
	// branches (CUT-gitea-primary 0c; review 242 B1: not before).
	agentsHere bool
	// primary: Gitea's own repository, not a pull mirror (review 242 B2).
	primary  bool
	mirrored *time.Time
	// took and stats time the scan of this repository (build log only)
	took  time.Duration
	stats *giteaStats
	main  []giteaCommit
	// mainCut: the default-branch walk stopped at mainMaxPages before the
	// window's start, so a branch commit not found there may still be on
	// main (Commit.MainUnread).
	mainCut bool
	// mainFailed: the default-branch walk failed (RepoCoverage.MainUnread).
	mainFailed bool
	branches   map[string][]giteaCommit
	err        error
}

// Build scans every repo's default branch and the branches that moved inside
// the window, and groups lineage-stamped commits by thread.
func (s *Service) Build(ctx context.Context, days int) Response {
	days = clampDays(days)
	now := s.now()
	since := now.AddDate(0, 0, -days)
	out := Response{
		GeneratedAt:  now,
		Since:        since,
		Days:         days,
		Reachability: probe.ReachFail,
		Threads:      []Thread{},
		Coverage:     []RepoCoverage{},
		Releases:     []ReleaseHead{},
		Errors:       []string{},
	}

	ctx, cancel := context.WithTimeout(ctx, buildTimeout)
	defer cancel()
	// One line per build with the time of each phase, to tell which part of
	// a cold build is slow (TD-617).
	var phase buildPhases
	phase.start = time.Now()
	defer func() { phase.log(days, len(out.Errors)) }()

	acc, err := s.access(ctx)
	if err != nil {
		out.Errors = append(out.Errors, "gitea access: "+err.Error())
		return out
	}
	g := &gitea{acc: acc, client: s.client}
	repos, err := g.repos(ctx)
	if err != nil {
		out.Errors = append(out.Errors, "list repos: "+err.Error())
		return out
	}
	phase.mark(&phase.list)
	repos, out.MirrorSync = s.refreshMirrors(ctx, g, repos)
	phase.mark(&phase.mirrors)

	scans := make([]repoScan, len(repos))
	sem := make(chan struct{}, repoConcurrency)
	var wg sync.WaitGroup
	for i, r := range repos {
		wg.Add(1)
		go func(i int, r giteaRepo) {
			defer wg.Done()
			defer safego.Recover("lineage.scan")
			sem <- struct{}{}
			defer func() { <-sem }()
			rg := &gitea{acc: g.acc, client: g.client, stats: &giteaStats{}}
			began := time.Now()
			scans[i] = scanRepo(ctx, rg, s.walks, r, since, now)
			scans[i].took, scans[i].stats = time.Since(began), rg.stats
			scans[i].agentsHere = acc.AgentOrg != "" && acc.AgentOrg == acc.Org
		}(i, r)
	}
	wg.Wait()
	phase.mark(&phase.scan)
	phase.slowest = slowestScans(scans, 3)
	agentScans, agentRepos := s.scanAgents(ctx, acc, scans, since)
	s.walks.prune(now.Add(-walkKeep))
	phase.mark(&phase.agents)

	threads := map[string]*threadAcc{}
	for _, sc := range append(append([]repoScan{}, scans...), agentScans...) {
		if sc.err != nil {
			out.Errors = append(out.Errors, sc.repo+": "+sc.err.Error())
		}
		out.Coverage = append(out.Coverage, collect(sc, threads))
	}
	out.Threads = finish(threads)
	rels := s.annotateReach(ctx, &out, scans)
	phase.mark(&phase.reach)
	out.Graph = buildGraph(scans, rels)
	phase.mark(&phase.graph)
	phase.repos = len(repos) + agentRepos

	switch {
	case len(out.Errors) == 0:
		out.Reachability = probe.ReachOK
	case len(out.Errors) < len(repos)+agentRepos:
		out.Reachability = probe.ReachDegraded
	}
	sort.Slice(out.Coverage, func(i, j int) bool { return out.Coverage[i].Repo < out.Coverage[j].Repo })
	return out
}

func scanRepo(ctx context.Context, g *gitea, walks *walkCache, r giteaRepo, since, now time.Time) repoScan {
	sc := repoScan{repo: r.Name, def: r.Default, branches: map[string][]giteaCommit{}, primary: !r.Mirror}
	if r.Mirror && r.MirrorUpdated.Year() > 1970 {
		at := r.MirrorUpdated.UTC()
		sc.mirrored = &at
	}
	sc.main, sc.err = walks.main(ctx, g, r.Name, r.Default, since, mainMaxPages, now)
	if sc.err != nil {
		sc.mainFailed = true
		return sc
	}
	sc.mainCut = len(sc.main) >= mainMaxPages*pageLimit
	onMain := make(map[string]bool, len(sc.main))
	for _, c := range sc.main {
		onMain[c.SHA] = true
	}
	brs, err := g.branches(ctx, r.Name)
	if err != nil {
		sc.err = fmt.Errorf("branches: %w", err)
		if !errors.Is(err, errBranchesCut) {
			return sc
		}
	}
	// Branch walks are independent and mostly one request each; read
	// branchConcurrency at once (TD-617: 113 branches of bifrost-ui read one
	// by one took 20.7 s of a cold build).
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, branchConcurrency)
	for _, b := range brs {
		if b.Name == r.Default || b.At.Before(since) {
			continue
		}
		wg.Add(1)
		go func(name, head string) {
			defer wg.Done()
			defer safego.Recover("lineage.branch")
			sem <- struct{}{}
			defer func() { <-sem }()
			// a branch walk stops where it joins the default branch
			cs, err := walks.branch(ctx, g, r.Name, name, head, since, branchMaxPages, func(sha string) bool { return onMain[sha] }, now)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				sc.err = errors.Join(sc.err, fmt.Errorf("branch %s: %w", name, err)) // a cut list stays reported (review 242 C)
				return
			}
			sc.branches[name] = cs
		}(b.Name, b.SHA)
	}
	wg.Wait()
	return sc
}

// scanAgents scans the branches agentd pushed to the agent organization
// (design v5 §5.2: agent branches go to an organization of their own, so a
// commit agentd made, with its Agentrt-Task, is found by task; T36). Each is
// read against the main of the delivery repository of the same name: an
// agent commit that landed is found there, and the walk stops where a branch
// joins it. The agent repository's own default branch is whatever was pushed
// first, not a main, so every branch of it is a branch. It returns the scans
// and how many repositories it read.
func (s *Service) scanAgents(ctx context.Context, acc Access, delivery []repoScan, since time.Time) ([]repoScan, int) {
	if acc.AgentOrg == "" || acc.AgentOrg == acc.Org {
		return nil, 0
	}
	ag := acc
	ag.Org = acc.AgentOrg
	g := &gitea{acc: ag, client: s.client}
	repos, err := g.repos(ctx)
	if err != nil {
		return []repoScan{{repo: acc.AgentOrg, agent: true, err: fmt.Errorf("list repos: %w", err)}}, 1
	}
	mains := map[string][]giteaCommit{}
	cuts := map[string]bool{}
	for _, sc := range delivery {
		mains[sc.repo] = sc.main
		cuts[sc.repo] = sc.mainCut
	}
	out := make([]repoScan, 0, len(repos))
	for _, r := range repos {
		sc := repoScan{repo: acc.AgentOrg + "/" + r.Name, agent: true, main: mains[r.Name], mainCut: cuts[r.Name], branches: map[string][]giteaCommit{}}
		onMain := make(map[string]bool, len(sc.main))
		for _, c := range sc.main {
			onMain[c.SHA] = true
		}
		brs, err := g.branches(ctx, r.Name)
		if err != nil {
			sc.err = fmt.Errorf("branches: %w", err)
			if !errors.Is(err, errBranchesCut) {
				out = append(out, sc)
				continue
			}
		}
		for _, b := range brs {
			if b.At.Before(since) {
				continue
			}
			cs, err := s.walks.branch(ctx, g, r.Name, b.Name, b.SHA, since, branchMaxPages, func(sha string) bool { return onMain[sha] }, s.now())
			if err != nil {
				sc.err = errors.Join(sc.err, fmt.Errorf("branch %s: %w", b.Name, err)) // a cut list stays reported (review 242 C)
				continue
			}
			sc.branches[b.Name] = cs
		}
		out = append(out, sc)
	}
	return out, len(repos)
}

type threadAcc struct {
	t           Thread
	transcripts map[string]bool
	byRepo      map[string][]Commit
}

func (a *threadAcc) add(c Commit) {
	a.byRepo[c.Repo] = append(a.byRepo[c.Repo], c)
	if c.Transcript != "" {
		a.transcripts[c.Transcript] = true
	}
	if a.t.FirstAt.IsZero() || c.At.Before(a.t.FirstAt) {
		a.t.FirstAt = c.At
	}
	if c.At.After(a.t.LastAt) {
		a.t.LastAt = c.At
	}
}

// collect adds one repo's lineage commits to threads and returns its coverage.
func collect(sc repoScan, threads map[string]*threadAcc) RepoCoverage {
	cov := RepoCoverage{Repo: sc.repo, MainCommits: len(sc.main), Branches: len(sc.branches), MirrorUpdated: sc.mirrored,
		Primary: sc.primary && !sc.agent, MainUnread: sc.mainFailed}
	if sc.agent {
		cov.MainCommits = 0 // its main is the delivery repository's, counted there
	}
	add := func(c Commit) {
		a := threads[c.Session]
		if a == nil {
			a = &threadAcc{
				t:           Thread{Session: c.Session, Link: sessionLink(c.Session)},
				transcripts: map[string]bool{},
				byRepo:      map[string][]Commit{},
			}
			threads[c.Session] = a
		}
		a.add(c)
	}

	seen := map[string]bool{}
	mi := newMainIndex(sc)
	for _, gc := range sc.main {
		if sc.agent {
			break // listed from the delivery repository
		}
		seen[gc.SHA] = true
		subject, t := parseMessage(gc.Msg)
		if t.session != "" {
			cov.WithSession++
		} else if t.agent {
			cov.AgentNoLineage++
		}
		if t.changeID != "" {
			cov.WithChangeID++
		}
		if t.session == "" && t.changeID == "" && t.task == "" {
			continue
		}
		add(Commit{Repo: sc.repo, SHA: gc.SHA, Subject: subject, At: gc.At, Session: t.session,
			Transcript: t.transcript, ChangeID: t.changeID, Task: t.task, Work: t.work, Ref: sc.def, Landed: true, LandedBy: "sha"})
	}

	names := make([]string, 0, len(sc.branches))
	for b := range sc.branches {
		names = append(names, b)
	}
	sort.Strings(names)
	for _, b := range names {
		for _, gc := range sc.branches[b] {
			if seen[gc.SHA] {
				continue
			}
			seen[gc.SHA] = true
			subject, t := parseMessage(gc.Msg)
			if t.session == "" && t.changeID == "" && t.task == "" {
				continue
			}
			dup, landedSHA, landedBy := mi.branchLanding(subject, t.changeID)
			switch {
			case dup && (sc.agent || sc.agentsHere && agentBranch(b) && t.task != ""):
				// An agent commit keeps its task, repository and branch: the
				// main commit that carries its Change-Id may carry no task, or
				// another (review 210 A1). It is the same change, landed at the
				// commit whose trailer it is (review 211 A1: not wherever the id
				// first appears, and as the trailer was parsed, in any case).
				landedSHA, landedBy = mi.trailerCID[t.changeID], "change_id"
			case dup:
				continue // the same change, already listed from main
			}
			add(Commit{Repo: sc.repo, SHA: gc.SHA, Subject: subject, At: gc.At, Session: t.session,
				Transcript: t.transcript, ChangeID: t.changeID, Task: t.task, Work: t.work, Ref: b,
				Landed: landedBy != "", LandedSHA: landedSHA, LandedBy: landedBy, MainUnread: landedBy == "" && sc.mainCut})
		}
	}
	return cov
}

// agentBranchName is a branch agentd pushes: refs/heads/agent/<task>/a<n>
// (store/kernel.go). Once Gitea is the primary, agent branches live in the
// delivery repository itself rather than in an organization of their own;
// they are read the same way there (CUT-gitea-primary-2026-10-17 step 0c).
var agentBranchName = regexp.MustCompile(`^agent/t_[0-9A-Za-z]+/a[0-9]+$`)

func agentBranch(name string) bool { return agentBranchName.MatchString(name) }

func finish(threads map[string]*threadAcc) []Thread {
	out := make([]Thread, 0, len(threads))
	for _, a := range threads {
		t := a.t
		t.Transcripts = make([]string, 0, len(a.transcripts))
		for tr := range a.transcripts {
			t.Transcripts = append(t.Transcripts, tr)
		}
		sort.Strings(t.Transcripts)
		t.Repos = make([]RepoCommits, 0, len(a.byRepo))
		for repo, cs := range a.byRepo {
			sort.SliceStable(cs, func(i, j int) bool { return cs[i].At.After(cs[j].At) })
			t.Repos = append(t.Repos, RepoCommits{Repo: repo, Commits: cs})
		}
		sort.Slice(t.Repos, func(i, j int) bool { return t.Repos[i].Repo < t.Repos[j].Repo })
		summarize(&t)
		out = append(out, t)
	}
	sort.Slice(out, func(i, j int) bool {
		// the no-session bucket goes last; otherwise most recent first
		if (out[i].Session == "") != (out[j].Session == "") {
			return out[j].Session == ""
		}
		return out[i].LastAt.After(out[j].LastAt)
	})
	return out
}

func clampDays(d int) int {
	if d <= 0 {
		return defaultDays
	}
	if d > maxDays {
		return maxDays
	}
	return d
}

// annotateReach adds Reached to every landed commit and the release heads.
// Release records are optional: without them lineage still answers v1.
func (s *Service) annotateReach(ctx context.Context, out *Response, scans []repoScan) []Release {
	if s.releases == nil {
		return nil
	}
	rels, err := s.releases(ctx)
	s.relsMu.Lock()
	if err == nil {
		s.lastRels = rels
	} else {
		out.ReleasesError = err.Error()
		rels = s.lastRels
	}
	s.relsMu.Unlock()
	if err != nil && rels == nil {
		return nil
	}
	out.Releases = heads(rels)
	ri := newReachIndex(scans, rels)
	for ti := range out.Threads {
		t := &out.Threads[ti]
		for ri2 := range t.Repos {
			cs := t.Repos[ri2].Commits
			for ci := range cs {
				cs[ci].Reached = ri.reached(cs[ci])
			}
		}
		summarize(t)
	}
	return rels
}

// mainIndex answers, for a branch commit, whether and how its change reached the default branch.
type mainIndex struct {
	trailerCID map[string]string // Change-Id trailer -> the default-branch commit that carries it (newest)
	anyCID     map[string]string // Change-Id anywhere in a default-branch message -> that sha
	subject    map[string]string // subject -> newest default-branch sha with it
}

func newMainIndex(sc repoScan) mainIndex {
	mi := mainIndex{trailerCID: map[string]string{}, anyCID: map[string]string{}, subject: map[string]string{}}
	for _, gc := range sc.main {
		subject, t := parseMessage(gc.Msg)
		if _, ok := mi.subject[subject]; !ok {
			mi.subject[subject] = gc.SHA
		}
		for _, cid := range changeIDsAnywhere(gc.Msg) {
			if _, ok := mi.anyCID[cid]; !ok {
				mi.anyCID[cid] = gc.SHA
			}
		}
		if t.changeID != "" {
			if _, ok := mi.trailerCID[t.changeID]; !ok {
				mi.trailerCID[t.changeID] = gc.SHA
			}
		}
	}
	return mi
}

// branchLanding: dup when a default-branch commit carries the same Change-Id
// trailer (the same change, listed from there); otherwise landedBy is
// "change_id" (folded into a squash), "subject" (no Change-Id, pre-hook
// heuristic) or "" (not landed).
func (mi mainIndex) branchLanding(subject, changeID string) (dup bool, landedSHA, landedBy string) {
	if changeID != "" {
		if _, ok := mi.trailerCID[changeID]; ok {
			return true, "", ""
		}
		if sha, ok := mi.anyCID[changeID]; ok {
			return false, sha, "change_id"
		}
		return false, "", ""
	}
	if sha, ok := mi.subject[subject]; ok {
		// before the hooks: rebased lanes keep their subject (prune-merged-branches.sh does the same)
		return false, sha, "subject"
	}
	return false, "", ""
}

// buildPhases times one Build. Each mark records the time since the previous
// mark; a phase a build never reached stays zero.
type buildPhases struct {
	start, last                               time.Time
	list, mirrors, scan, agents, reach, graph time.Duration
	repos                                     int
	slowest                                   string
}

// slowestScans names the n slowest repository scans as
// "repo:<ms>ms/<requests>req/<max request ms>max", slowest first.
func slowestScans(scans []repoScan, n int) string {
	s := append([]repoScan(nil), scans...)
	sort.Slice(s, func(i, j int) bool { return s[i].took > s[j].took })
	var parts []string
	for _, sc := range s {
		if len(parts) == n || sc.stats == nil {
			break
		}
		parts = append(parts, fmt.Sprintf("%s:%dms/%dreq/%dmax", sc.repo, sc.took.Milliseconds(),
			sc.stats.n.Load(), time.Duration(sc.stats.max.Load()).Milliseconds()))
	}
	return strings.Join(parts, ",")
}

func (p *buildPhases) mark(d *time.Duration) {
	now := time.Now()
	from := p.last
	if from.IsZero() {
		from = p.start
	}
	*d, p.last = now.Sub(from), now
}

func (p *buildPhases) log(days, errs int) {
	ms := func(d time.Duration) int64 { return d.Milliseconds() }
	slog.Info("lineage build", "days", days, "repos", p.repos, "errors", errs,
		"total_ms", ms(time.Since(p.start)), "list_ms", ms(p.list), "mirrors_ms", ms(p.mirrors),
		"scan_ms", ms(p.scan), "slowest", p.slowest, "agents_ms", ms(p.agents), "reach_ms", ms(p.reach), "graph_ms", ms(p.graph))
}
