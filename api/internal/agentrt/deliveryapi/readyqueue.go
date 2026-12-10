package deliveryapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile"
)

// ReadyQueueRoute is GET /api/v1/delivery/ready-queue?repo=…: for each
// repository the landing pipeline lands (its LANDING_REPOS), the ready/
// branches there now and where each is (deliveryview.FoldReadyBranch); the
// ones whose change main already has are listed apart (on_main), since no
// landing is left to do for them, and so are the refused and CI-red ones
// (stopped), which wait for a new push. repo, when given, keeps that repository.
// Read-only; viewer and above.
type ReadyQueueRoute struct {
	// Repos reads the repositories the landing pipeline lands; nil means
	// not wired.
	Repos func(ctx context.Context) ([]deliveryview.LandingRepo, error)
	// Get reads Gitea's API (cached by the wiring): main's head, the
	// branches, the commit lists; nil means not wired.
	Get deliveryview.GiteaGet
	// Runs reads the recorded runs of commits (pipeline_seen); nil means the
	// evidence ledger is not connected.
	Runs func(ctx context.Context, commits []string) ([]deliveryview.Run, error)
	// Live reads one pipeline's runs the cluster keeps; nil means not
	// connected.
	Live func(ctx context.Context, pipeline string) ([]deliveryview.LiveRun, error)
	// Now is the clock; nil is time.Now.
	Now func() time.Time
	// Cache, when set, keeps the last read of the queue: a request answers
	// it and a read in the background, with readyRefreshBudget, renews it
	// (ReadyCache). nil reads on each request within reachTimeout.
	Cache *ReadyCache
}

// ReadyCache keeps the last read of the queue per repo= value; its zero
// value is ready to use. 2026-12-04, STG 3009b7ab9: Gitea answered the
// branch lists and commit lists of a cold read in more than the 14 s a
// request leaves them, warm or cold, and every commit list is read again
// whenever main moves; so a request no longer waits on Gitea for more than
// reachTimeout, and the queue it answers says when it was read (as_of).
type ReadyCache struct {
	// Keep keeps the last read of the whole queue (no repo=) across
	// restarts, in the platform's state store (statefile), at most one write
	// in readySaveEvery: the first request after a restart answers it, as_of and
	// all. 2026-12-10, PROD: a cold read took 75 s, every request until it
	// ended got a 503, and four releases an hour made that 7% of them.
	Keep bool

	mu      sync.Mutex
	loaded  bool
	savedAt time.Time
	kept    map[string]readyKept
	reading map[string]chan struct{}
}

type readyKept struct {
	out map[string]any
	at  time.Time
}

// The bounds of one read of the queue, beside reachTimeout: each Gitea read
// is one page of 50.
const (
	// readyMaxBranches is the most ready/ branches of one repository read;
	// the rest are counted in not_read.
	readyMaxBranches = 40
	// readyBranchPages bounds the branch list of one repository.
	readyBranchPages = 10
	// readyAheadPages bounds the commits a branch has that main lacks.
	readyAheadPages = 2
	// readyMainPages bounds the commits main gained since a branch was cut,
	// whose Change-Ids say whether main has the branch's change.
	readyMainPages = 4
	// readyContentDirs bounds the directories read, at each head, to judge
	// a branch by content (contentOnMain): two contents reads each.
	readyContentDirs = 10
	// readyParallel is the most Gitea reads of one repository's branches
	// under way at once; the repositories are read side by side.
	readyParallel = 4
	// readyGiteaShare is the part of reachTimeout the Gitea reads may take,
	// so the recorded runs and the runs under way are still read after them.
	// 2026-12-04, STG 375649ee9: the first read after a restart read the
	// branches one after another, used all 20 s, and every branch then said
	// "the finished runs were not read: context deadline exceeded".
	readyGiteaShare = 14 * time.Second
	// readyRefreshBudget bounds a read of the queue in the background
	// (ReadyCache), and readyRefreshGitea its Gitea reads.
	readyRefreshBudget = 90 * time.Second
	readyRefreshGitea  = 75 * time.Second
	// readyFresh is how old a kept read is answered without starting a new
	// one; an older one starts a read, and is answered when that read does
	// not end within reachTimeout.
	readyFresh = 30 * time.Second
	// readySaveEvery is the least time between two writes of the state file,
	// and readyStateWait bounds the one read of it.
	readySaveEvery = 5 * time.Minute
	readyStateWait = 3 * time.Second
)

// ReadyRepo is one repository of the queue.
type ReadyRepo struct {
	Repo       string                     `json:"repo"`
	CIPipeline string                     `json:"ci_pipeline,omitempty"`
	Main       string                     `json:"main,omitempty"`
	Waiting    []deliveryview.ReadyBranch `json:"waiting"`
	OnMain     []deliveryview.ReadyBranch `json:"on_main"`
	// Stopped are the branches nothing lands until a new push (stopped()):
	// refused, CI red, or idle past readyIdle; so they are not waiting. 2026-12-04, STG 4b846d3a5:
	// 46 of the 55 "waiting" were refused long ago, listed as waiting.
	Stopped []deliveryview.ReadyBranch `json:"stopped"`
	// NotRead counts the ready/ branches over the bound, or past the end of
	// the branch pages read.
	NotRead int `json:"not_read,omitempty"`
	// Reason says why the repository's branches were not read.
	Reason string `json:"reason,omitempty"`
}

func (rt ReadyQueueRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	repo := strings.TrimSpace(r.URL.Query().Get("repo"))
	if r.URL.Query().Has("repo") && !deliveryreadings.RepoName(repo) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repo is a repository name"})
		return
	}
	if rt.Get == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the Gitea reader is not connected"})
		return
	}
	if rt.Cache == nil {
		ctx, cancel := context.WithTimeout(r.Context(), reachTimeout)
		defer cancel()
		writeJSON(w, http.StatusOK, rt.read(ctx, repo, readyGiteaShare))
		return
	}
	out, ok := rt.Cache.answer(r.Context(), rt, repo)
	if !ok {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the queue is being read for the first time since the platform started; ask again in a minute"})
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// answer is the kept read of repo. One older than readyFresh starts a read
// in the background (one per repo= value at a time) and is answered at
// once, its as_of saying how old it is; the next request gets the new one.
// With none kept yet it waits for the read up to readyWait. false when
// there is none yet.
func (c *ReadyCache) answer(ctx context.Context, rt ReadyQueueRoute, repo string) (map[string]any, bool) {
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	c.mu.Lock()
	c.load()
	k, have := c.kept[repo]
	if have && now().Sub(k.at) < readyFresh {
		c.mu.Unlock()
		return k.out, true
	}
	done, under := c.reading[repo]
	if !under {
		if c.reading == nil {
			c.reading = map[string]chan struct{}{}
		}
		done = make(chan struct{})
		c.reading[repo] = done
		safego.Go("deliveryapi.readyCache", func() {
			defer close(done)
			rctx, cancel := context.WithTimeout(context.Background(), readyRefreshBudget)
			defer cancel()
			out := rt.read(rctx, repo, readyRefreshGitea)
			c.mu.Lock()
			defer c.mu.Unlock()
			if c.kept == nil {
				c.kept = map[string]readyKept{}
			}
			at := now()
			c.kept[repo] = readyKept{out: out, at: at}
			delete(c.reading, repo)
			if c.Keep && repo == "" && at.Sub(c.savedAt) >= readySaveEvery {
				c.savedAt = at
				safego.Go("deliveryapi.readySave", func() { saveReady(out) })
			}
		})
	}
	if have {
		c.mu.Unlock()
		return k.out, true
	}
	c.mu.Unlock()
	wait := time.NewTimer(readyWait)
	defer wait.Stop()
	select {
	case <-done:
	case <-wait.C:
	case <-ctx.Done():
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	k, have = c.kept[repo]
	return k.out, have
}

// load puts the read the state file keeps into kept, once, as a read too old
// not to be renewed; a file that is missing or not read leaves kept empty.
// The caller holds mu.
func (c *ReadyCache) load() {
	if c.loaded || !c.Keep {
		return
	}
	c.loaded = true
	file := readyStateFile()
	if _, have := c.kept[""]; have || file == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), readyStateWait)
	defer cancel()
	raw, err := statefile.ReadFileContext(ctx, file)
	if err != nil {
		return
	}
	var out map[string]any
	if json.Unmarshal(raw, &out) != nil || out["as_of"] == nil {
		return
	}
	if c.kept == nil {
		c.kept = map[string]readyKept{}
	}
	c.kept[""] = readyKept{out: out}
}

// readyStateFile is where the read is kept; "" with no data directory, and
// nothing is kept then.
func readyStateFile() string {
	if dir := strings.TrimSpace(os.Getenv("PLATFORM_DATA_DIR")); dir != "" {
		return filepath.Join(dir, "delivery", "ready-queue.json")
	}
	return ""
}

// saveReady writes a read of the queue to the state file; a write that fails
// costs the next restart a cold read.
func saveReady(out map[string]any) {
	file := readyStateFile()
	if file == "" {
		return
	}
	raw, err := json.Marshal(out)
	if err == nil {
		err = statefile.WriteFile(file, raw, 0o600)
	}
	if err != nil {
		slog.Warn("the ready queue was not kept for a restart", "err", err)
	}
}

// read is one read of the queue: the repositories that land (repo, when
// not "", keeps that one), each one's branches, with giteaBudget for the
// Gitea reads; as_of is when the read ended.
func (rt ReadyQueueRoute) read(ctx context.Context, repo string, giteaBudget time.Duration) map[string]any {
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	out := map[string]any{"landing_repos": deliveryview.LandingVar + " of the " + deliveryview.LandPipeline + " Pipeline"}

	var repos []deliveryview.LandingRepo
	var err error
	if rt.Repos == nil {
		err = errNotWired
	} else {
		repos, err = rt.Repos(ctx)
	}
	if err != nil {
		out["landing_repos_reason"] = "the repositories that land were not read: " + reasonOf(err)
		repos = nil
		if repo != "" {
			repos = []deliveryview.LandingRepo{{Name: repo}}
		}
	} else if repo != "" {
		kept := []deliveryview.LandingRepo{{Name: repo}}
		found := false
		for _, l := range repos {
			if l.Name == repo {
				kept, found = []deliveryview.LandingRepo{l}, true
			}
		}
		repos = kept
		if !found {
			out["repos"] = []ReadyRepo{{Repo: repo, Waiting: []deliveryview.ReadyBranch{}, OnMain: []deliveryview.ReadyBranch{}, Stopped: []deliveryview.ReadyBranch{},
				Reason: repo + " is not in " + deliveryview.LandingVar + ": it does not land through ready/"}}
			out["as_of"] = now().UTC().Truncate(time.Second).Format(time.RFC3339)
			return out
		}
	}
	out["repos"] = rt.readQueue(ctx, repos, giteaBudget)
	out["as_of"] = now().UTC().Truncate(time.Second).Format(time.RFC3339)
	return out
}

// readQueue reads the queue of each repository: Gitea first (branches, what
// main has; the repositories side by side, at most readyParallel branches of
// one at once, within giteaBudget), then the recorded runs of every head
// in one read, then the runs under way of each pipeline once.
func (rt ReadyQueueRoute) readQueue(ctx context.Context, repos []deliveryview.LandingRepo, giteaBudget time.Duration) []ReadyRepo {
	out := make([]ReadyRepo, len(repos))
	ins := make([][]deliveryview.ReadyIn, len(repos))
	gctx, cancel := context.WithTimeout(ctx, giteaBudget)
	defer cancel()
	var wg sync.WaitGroup
	for i, l := range repos {
		wg.Add(1)
		go func(i int, l deliveryview.LandingRepo) {
			defer wg.Done()
			defer safego.Recover("deliveryapi.readyQueue")
			out[i], ins[i] = rt.readRepo(gctx, l)
		}(i, l)
	}
	wg.Wait()
	var heads []string
	for i := range repos {
		for _, in := range ins[i] {
			heads = append(heads, in.Branch.Head.SHA)
		}
	}

	runs, runsReason := rt.readRuns(ctx, heads)
	live, liveReason := rt.readLive(ctx, repos)
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	for i := range repos {
		for _, in := range ins[i] {
			in.RunsRead, in.RunsReason = runs != nil, runsReason
			if runs != nil {
				in.Runs = runs[in.Branch.Head.SHA]
			}
			in.LiveRead, in.LiveReason, in.Live = live != nil, liveReason, live
			b := deliveryview.FoldReadyBranch(in)
			switch {
			case b.OnMain:
				out[i].OnMain = append(out[i].OnMain, b)
			case stopped(b, now()):
				out[i].Stopped = append(out[i].Stopped, b)
			default:
				out[i].Waiting = append(out[i].Waiting, b)
			}
		}
		sortReady(out[i].Waiting)
		sortReady(out[i].OnMain)
		sortReady(out[i].Stopped)
	}
	return out
}

// readyIdle is how long after its push a branch with a green CI run or no
// run at all, and nothing under way, is stopped: a landing run waits at
// most 3 h for its turn and works 50 min (pipeline-land.yaml), so past
// this no run of it is left to land it. 2026-12-04, STG 29042cf37: five
// green branches of days ago, their landings long gone, read as waiting.
const readyIdle = 4 * time.Hour

// stopped says whether nothing lands b until a new push: its newest landing
// was refused or its newest CI failed; or its CI is green or it has no run,
// nothing is under way, and it was pushed (committed, when no push time was
// read) more than readyIdle ago.
func stopped(b deliveryview.ReadyBranch, now time.Time) bool {
	switch b.State {
	case deliveryview.ReadyRefused, deliveryview.ReadyCIRed:
		return true
	case deliveryview.ReadyCIGreen, deliveryview.ReadyNoRun:
		at := b.PushedAt
		if at.IsZero() {
			at = b.CommittedAt
		}
		return !at.IsZero() && now.Sub(at) > readyIdle
	}
	return false
}

// readRepo reads one repository from Gitea: main's head, its ready/
// branches, and for each branch whether main has its change, at most
// readyParallel branches at once; the branches keep Gitea's order.
func (rt ReadyQueueRoute) readRepo(ctx context.Context, l deliveryview.LandingRepo) (ReadyRepo, []deliveryview.ReadyIn) {
	out := ReadyRepo{Repo: l.Name, CIPipeline: l.CIPipeline, Waiting: []deliveryview.ReadyBranch{}, OnMain: []deliveryview.ReadyBranch{}, Stopped: []deliveryview.ReadyBranch{}}
	main, err := deliveryview.ReadBranchHead(ctx, rt.Get, l.Name, "main")
	if err != nil {
		out.Reason = "main was not read: " + reasonOf(err)
		return out, nil
	}
	out.Main = main
	branches, complete, err := deliveryview.ReadBranches(ctx, rt.Get, l.Name, deliveryview.ReadyPrefix, readyBranchPages)
	if err != nil {
		out.Reason = "the branches were not read: " + reasonOf(err)
		return out, nil
	}
	if !complete {
		out.Reason = "more branches than the pages read: the list may be short"
	}
	if len(branches) > readyMaxBranches {
		out.NotRead = len(branches) - readyMaxBranches
		branches = branches[:readyMaxBranches]
	}
	ins := make([]deliveryview.ReadyIn, len(branches))
	slots := make(chan struct{}, readyParallel)
	var wg sync.WaitGroup
	for j, b := range branches {
		wg.Add(1)
		slots <- struct{}{}
		go func(j int, b deliveryview.GiteaBranch) {
			defer func() { <-slots; wg.Done() }()
			defer safego.Recover("deliveryapi.readRepo")
			in := deliveryview.ReadyIn{Branch: b, CIPipeline: l.CIPipeline}
			in.Ahead, in.MainSince, in.AheadRead, in.MainReason, in.ContentOnMain = rt.mainHas(ctx, l.Name, b.Head.SHA, main)
			ins[j] = in
		}(j, b)
	}
	wg.Wait()
	return out, ins
}

// mainHas reads the commits head has that main lacks and, when there are
// some, the commits main gained since head was cut; when those do not say
// main has the change and main gained some, whether main has it by content
// (contentOnMain). A list cut short by its bound reads as not read, unless
// what was read already answers.
func (rt ReadyQueueRoute) mainHas(ctx context.Context, repo, head, main string) (ahead, since []deliveryview.GiteaCommit, read bool, reason string, content bool) {
	ahead, complete, err := deliveryview.CommitsNotIn(ctx, rt.Get, repo, head, main, readyAheadPages)
	switch {
	case err != nil:
		return nil, nil, false, reasonOf(err), false
	case !complete:
		return nil, nil, false, "the branch has more commits main lacks than the pages read", false
	case len(ahead) == 0:
		return ahead, nil, true, "", false
	}
	since, complete, err = deliveryview.CommitsNotIn(ctx, rt.Get, repo, main, head, readyMainPages)
	if err != nil {
		return nil, nil, false, reasonOf(err), false
	}
	if on, _ := deliveryview.OnMainOf(ahead, since); !on {
		if len(since) > 0 {
			content = rt.contentOnMain(ctx, repo, head, main)
		}
		if !content && !complete {
			return nil, nil, false, "main gained more commits since the branch was cut than the pages read", false
		}
	}
	return ahead, since, true, "", content
}

// contentOnMain says whether main's head holds head's change file for file
// (deliveryview.ContentOnMain): the commits head has that main lacks read
// again with their files (one page for most branches), then each directory
// those files are in, at both heads (two contents reads each). Not judged,
// and so false: a merge among those commits (its files are not its whole
// change), more than ContentMaxFiles files or readyContentDirs directories,
// any read that fails (a directory absent at one head among them).
// 2026-12-05: infra ready/engine-stg-2bbbcba stayed waiting after its
// patch landed as 69458860 under another Change-Id.
func (rt ReadyQueueRoute) contentOnMain(ctx context.Context, repo, head, main string) bool {
	commits, complete, err := deliveryview.CommitsWithFilesNotIn(ctx, rt.Get, repo, head, main, readyAheadPages)
	if err != nil || !complete {
		return false
	}
	seen := map[string]bool{}
	var paths []string
	for _, c := range commits {
		if len(c.Parents) > 1 {
			return false
		}
		for _, f := range c.Files {
			if !seen[f] {
				seen[f] = true
				paths = append(paths, f)
			}
		}
	}
	if len(paths) == 0 || len(paths) > deliveryview.ContentMaxFiles {
		return false
	}
	dirSet := map[string]bool{}
	for _, p := range paths {
		dirSet[path.Dir(p)] = true
	}
	if len(dirSet) > readyContentDirs {
		return false
	}
	dirs := make([]string, 0, len(dirSet))
	for d := range dirSet {
		dirs = append(dirs, d)
	}
	sort.Strings(dirs)
	atHead, atMain := map[string]string{}, map[string]string{}
	for _, d := range dirs {
		for _, side := range []struct {
			ref string
			to  map[string]string
		}{{head, atHead}, {main, atMain}} {
			blobs, err := deliveryview.DirBlobs(ctx, rt.Get, repo, d, side.ref)
			if err != nil {
				return false
			}
			for p, id := range blobs {
				side.to[p] = id
			}
		}
	}
	on, judged := deliveryview.ContentOnMain(paths, atHead, atMain)
	return on && judged
}

// readRuns reads the recorded runs of the heads, by revision; nil and the
// reason when they were not read.
func (rt ReadyQueueRoute) readRuns(ctx context.Context, heads []string) (map[string][]deliveryview.Run, string) {
	if rt.Runs == nil {
		return nil, "the evidence ledger is not connected"
	}
	out := map[string][]deliveryview.Run{}
	if len(heads) == 0 {
		return out, ""
	}
	runs, err := rt.Runs(ctx, heads)
	if err != nil {
		return nil, reasonOf(err)
	}
	for _, r := range runs {
		out[r.Revision] = append(out[r.Revision], r)
	}
	return out, ""
}

// readLive reads the runs under way of the landing pipeline and of each
// repository's CI pipeline, each once; nil and the reason when any was not
// read.
func (rt ReadyQueueRoute) readLive(ctx context.Context, repos []deliveryview.LandingRepo) ([]deliveryview.LiveRun, string) {
	if rt.Live == nil {
		return nil, "the cluster's runs are not connected"
	}
	pipelines := []string{deliveryview.LandPipeline}
	seen := map[string]bool{deliveryview.LandPipeline: true}
	for _, l := range repos {
		if l.CIPipeline != "" && !seen[l.CIPipeline] {
			seen[l.CIPipeline] = true
			pipelines = append(pipelines, l.CIPipeline)
		}
	}
	out := []deliveryview.LiveRun{}
	for _, p := range pipelines {
		runs, err := rt.Live(ctx, p)
		if err != nil {
			return nil, "the runs of " + p + " were not read: " + reasonOf(err)
		}
		out = append(out, runs...)
	}
	return out, ""
}

// sortReady puts the branches in the order they were pushed, oldest first;
// a branch with no known push time last, by name.
func sortReady(b []deliveryview.ReadyBranch) {
	sort.SliceStable(b, func(i, j int) bool {
		x, y := b[i].PushedAt, b[j].PushedAt
		switch {
		case x.IsZero() != y.IsZero():
			return !x.IsZero()
		case !x.Equal(y):
			return x.Before(y)
		}
		return b[i].Branch < b[j].Branch
	})
}

var errNotWired = errors.New("not wired")

// readyWait is how long a request with no kept read waits for the first
// read under way (ReadyCache.answer); a variable so a test need not wait.
// 2026-12-04, PROD f55e77a0: the first read after a restart waited 20 s
// (reachTimeout) and ended in a 503 all the same, the read taking longer.
var readyWait = 5 * time.Second

// anAddress is a URL in an error's text.
var anAddress = regexp.MustCompile(`"?https?://[^\s"]+"?`)

// reasonOf is an error's text for a reason a reader sees: what went wrong,
// without the address it was read from (a *url.Error names the whole
// in-cluster URL: 2026-12-04, STG 375649ee9, a reason showed Gitea's).
func reasonOf(err error) string {
	var u *url.Error
	if errors.As(err, &u) {
		err = u.Err
	}
	return strings.TrimSpace(anAddress.ReplaceAllString(err.Error(), "<address>"))
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
