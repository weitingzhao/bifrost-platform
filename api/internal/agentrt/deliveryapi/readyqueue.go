package deliveryapi

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// ReadyQueueRoute is GET /api/v1/delivery/ready-queue?repo=…: for each
// repository the landing pipeline lands (its LANDING_REPOS), the ready/
// branches there now and where each is (deliveryview.FoldReadyBranch); the
// ones whose change main already has are listed apart (on_main), since the
// landing pipeline removes them. repo, when given, keeps that repository.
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
	// readyParallel is the most Gitea reads of one repository's branches
	// under way at once; the repositories are read side by side.
	readyParallel = 8
	// readyGiteaShare is the part of reachTimeout the Gitea reads may take,
	// so the recorded runs and the runs under way are still read after them.
	// 2026-12-04, STG 375649ee9: the first read after a restart read the
	// branches one after another, used all 20 s, and every branch then said
	// "the finished runs were not read: context deadline exceeded".
	readyGiteaShare = 14 * time.Second
)

// ReadyRepo is one repository of the queue.
type ReadyRepo struct {
	Repo       string                     `json:"repo"`
	CIPipeline string                     `json:"ci_pipeline,omitempty"`
	Main       string                     `json:"main,omitempty"`
	Waiting    []deliveryview.ReadyBranch `json:"waiting"`
	OnMain     []deliveryview.ReadyBranch `json:"on_main"`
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
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	ctx, cancel := context.WithTimeout(r.Context(), reachTimeout)
	defer cancel()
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
			out["repos"] = []ReadyRepo{{Repo: repo, Waiting: []deliveryview.ReadyBranch{}, OnMain: []deliveryview.ReadyBranch{},
				Reason: repo + " is not in " + deliveryview.LandingVar + ": it does not land through ready/"}}
			out["as_of"] = now().UTC().Truncate(time.Second).Format(time.RFC3339)
			writeJSON(w, http.StatusOK, out)
			return
		}
	}
	out["repos"] = rt.readQueue(ctx, repos)
	out["as_of"] = now().UTC().Truncate(time.Second).Format(time.RFC3339)
	writeJSON(w, http.StatusOK, out)
}

// readQueue reads the queue of each repository: Gitea first (branches, what
// main has; the repositories side by side, at most readyParallel branches of
// one at once, within readyGiteaShare), then the recorded runs of every head
// in one read, then the runs under way of each pipeline once.
func (rt ReadyQueueRoute) readQueue(ctx context.Context, repos []deliveryview.LandingRepo) []ReadyRepo {
	out := make([]ReadyRepo, len(repos))
	ins := make([][]deliveryview.ReadyIn, len(repos))
	gctx, cancel := context.WithTimeout(ctx, readyGiteaShare)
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
	for i := range repos {
		for _, in := range ins[i] {
			in.RunsRead, in.RunsReason = runs != nil, runsReason
			if runs != nil {
				in.Runs = runs[in.Branch.Head.SHA]
			}
			in.LiveRead, in.LiveReason, in.Live = live != nil, liveReason, live
			b := deliveryview.FoldReadyBranch(in)
			if b.OnMain {
				out[i].OnMain = append(out[i].OnMain, b)
			} else {
				out[i].Waiting = append(out[i].Waiting, b)
			}
		}
		sortReady(out[i].Waiting)
		sortReady(out[i].OnMain)
	}
	return out
}

// readRepo reads one repository from Gitea: main's head, its ready/
// branches, and for each branch whether main has its change, at most
// readyParallel branches at once; the branches keep Gitea's order.
func (rt ReadyQueueRoute) readRepo(ctx context.Context, l deliveryview.LandingRepo) (ReadyRepo, []deliveryview.ReadyIn) {
	out := ReadyRepo{Repo: l.Name, CIPipeline: l.CIPipeline, Waiting: []deliveryview.ReadyBranch{}, OnMain: []deliveryview.ReadyBranch{}}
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
			in.Ahead, in.MainSince, in.AheadRead, in.MainReason = rt.mainHas(ctx, l.Name, b.Head.SHA, main)
			ins[j] = in
		}(j, b)
	}
	wg.Wait()
	return out, ins
}

// mainHas reads the commits head has that main lacks and, when there are
// some, the commits main gained since head was cut. A list cut short by its
// bound reads as not read, unless what was read already answers.
func (rt ReadyQueueRoute) mainHas(ctx context.Context, repo, head, main string) (ahead, since []deliveryview.GiteaCommit, read bool, reason string) {
	ahead, complete, err := deliveryview.CommitsNotIn(ctx, rt.Get, repo, head, main, readyAheadPages)
	switch {
	case err != nil:
		return nil, nil, false, reasonOf(err)
	case !complete:
		return nil, nil, false, "the branch has more commits main lacks than the pages read"
	case len(ahead) == 0:
		return ahead, nil, true, ""
	}
	since, complete, err = deliveryview.CommitsNotIn(ctx, rt.Get, repo, main, head, readyMainPages)
	if err != nil {
		return nil, nil, false, reasonOf(err)
	}
	if on, _ := deliveryview.OnMainOf(ahead, since); !on && !complete {
		return nil, nil, false, "main gained more commits since the branch was cut than the pages read"
	}
	return ahead, since, true, ""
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
