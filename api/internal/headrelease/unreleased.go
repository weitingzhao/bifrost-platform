package headrelease

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// The commits main has that PROD does not run yet: what PROD runs of a
// repository is read where RunningOf reads it (the release records, then
// the delivery runs of deliverables.yaml); the commits between it and main
// from Gitea (git log main --not <prod>); when each entered main from the
// landing that put it there (pipeline_seen), else from its commit date.

// unreleasedPages bounds the commits listed: 50 a page.
const unreleasedPages = 4

// unreleasedTimeout bounds one read: the records, main, the commit list and
// the landings.
const unreleasedTimeout = 20 * time.Second

// Entered sources: the landing that put a commit on main, or its commit date
// when no recorded landing did.
const (
	EnteredLanding   = "landing"
	EnteredCommitted = "committed"
)

// UnreleasedCommit is one commit main has that PROD does not run.
type UnreleasedCommit struct {
	Commit        string    `json:"commit"`
	Title         string    `json:"title"`
	EnteredMain   time.Time `json:"entered_main_at,omitzero"`
	EnteredSource string    `json:"entered_main_source,omitempty"`
	// Waiting is how long since it entered main, in seconds.
	Waiting int64 `json:"waiting_seconds"`
}

// ProdRunning is the PROD environment the list is against.
type ProdRunning struct {
	Deliverable string    `json:"deliverable"`
	Environment string    `json:"environment"`
	Pipeline    string    `json:"pipeline"`
	Source      string    `json:"source"`
	Commit      string    `json:"commit"`
	Run         string    `json:"run,omitempty"`
	Since       time.Time `json:"since,omitzero"`
}

// ProdOf picks, of what every environment runs, the PROD environments that
// run a commit of repo; why, when there is none, says what was read instead.
func ProdOf(running []Running, repo string) (prod []ProdRunning, why string) {
	var reasons []string
	for _, r := range running {
		if r.Environment == "" || !isProd(r.Environment, r.Pipeline) {
			if r.Environment == "" && r.Reason != "" {
				reasons = append(reasons, r.Deliverable+": "+r.Reason)
			}
			continue
		}
		c := r.Commits[repo]
		if r.Reason != "" || c == "" {
			why := r.Reason
			if why == "" {
				why = "what it runs names no commit of " + repo
			}
			reasons = append(reasons, r.Deliverable+": "+why)
			continue
		}
		prod = append(prod, ProdRunning{Deliverable: r.Deliverable, Environment: r.Environment, Pipeline: r.Pipeline,
			Source: r.Source, Commit: c, Run: r.Run, Since: r.Since})
	}
	if len(prod) > 0 {
		return prod, ""
	}
	if len(reasons) == 0 {
		return nil, "no environment the platform reads (release records, workload images, deliverables.yaml) delivers " + repo + " to PROD"
	}
	return nil, "what PROD runs of " + repo + " is not read: " + strings.Join(reasons, "; ")
}

// EnteredMain gives each commit of main (newest first, as Gitea lists them)
// when it entered main: the earliest recorded landing whose landed commit is
// it or a newer commit of the list (a landing of several commits lands its
// top one), else its commit date. It is pure.
func EnteredMain(commits []deliveryview.GiteaCommit, runs []deliveryview.Run) []UnreleasedCommit {
	landedAt := map[string]time.Time{}
	for _, r := range runs {
		if r.Pipeline != deliveryview.LandPipeline || !strings.HasPrefix(r.Outcome, "landed") || r.LandedCommit == "" || r.CompletedAt.IsZero() {
			continue
		}
		if t, ok := landedAt[r.LandedCommit]; !ok || r.CompletedAt.Before(t) {
			landedAt[r.LandedCommit] = r.CompletedAt.UTC()
		}
	}
	out := make([]UnreleasedCommit, len(commits))
	var by time.Time
	for i, c := range commits {
		if t, ok := landedAt[c.SHA]; ok && (by.IsZero() || t.Before(by)) {
			by = t
		}
		out[i] = UnreleasedCommit{Commit: c.SHA, Title: c.Title()}
		switch {
		case !by.IsZero():
			out[i].EnteredMain, out[i].EnteredSource = by, EnteredLanding
		case !c.Committed.IsZero():
			out[i].EnteredMain, out[i].EnteredSource = c.Committed.UTC(), EnteredCommitted
		}
	}
	return out
}

// UnreleasedRoute is GET /api/v1/delivery/unreleased?repo=…: the commits
// main has that PROD does not run, how many, each with when it entered main
// and how long it has waited, the oldest apart. A repository whose PROD the
// platform does not read is answered with the reason. places says how far
// each environment that runs the repository is behind main; at=<commit>,…
// (7 to 40 hex digits each) asks the same of commits held elsewhere, a
// shared checkout's HEAD for one. Read-only; viewer and above.
type UnreleasedRoute struct {
	RepoOK func(string) bool
	// Now is the clock; nil is time.Now.
	Now func() time.Time
	// World is one pass's world (the delivery runs of deliverables.yaml),
	// nil when the delivery service or the evidence ledger is not connected.
	World func() *Live
	// Recorded is the release records; nil, or one that gives nil, reads
	// none.
	Recorded func() *Recorded
	// Get reads Gitea's API (main's head, the commit list); nil means not
	// wired.
	Get deliveryview.GiteaGet
	// Landings reads the recorded runs of commits (pipeline_seen); nil means
	// not connected, and every commit's time is its commit date.
	Landings func(ctx context.Context, commits []string) ([]deliveryview.Run, error)
	// Share, when set, lets reads that come together share the release
	// records and the workloads' tags (Shared).
	Share *Shared
}

func (rt UnreleasedRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	repo := strings.TrimSpace(r.URL.Query().Get("repo"))
	if repo == "" || !rt.RepoOK(repo) || strings.HasSuffix(repo, ".git") {
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": "repo is required: a repository name"})
		return
	}
	heads, headsErr := askedHeads(r.URL.Query().Get("at"))
	if headsErr != nil {
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": headsErr.Error()})
		return
	}
	world := rt.World()
	if world == nil || rt.Get == nil {
		writeRouteJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the delivery service, the evidence ledger or the Gitea reader is not connected"})
		return
	}
	table, _, err := LoadTable()
	if err != nil {
		writeRouteJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	ctx, cancel := context.WithTimeout(r.Context(), unreleasedTimeout)
	defer cancel()
	var rec *Recorded
	if rt.Recorded != nil {
		rec = rt.Share.Wrap(rt.Recorded())
	}
	asOf := now().UTC().Truncate(time.Second)
	out := map[string]any{"repo": repo, "as_of": asOf.Format(time.RFC3339)}
	answer := func(reason string) {
		out["reason"] = reason
		writeRouteJSON(w, http.StatusOK, out)
	}
	running := RunningOf(ctx, Sources{World: world, Table: table, Records: rec}, repo, now)
	prods, why := ProdOf(running, repo)
	if why != "" {
		answer(why)
		return
	}
	main, err := deliveryview.ReadBranchHead(ctx, rt.Get, repo, "main")
	if err != nil || main == "" {
		answer("main of " + repo + " was not read: " + errOr(err, "no head"))
		return
	}
	out["main"] = main
	// The PROD environment furthest behind main is the one the list is
	// against; the others are listed beside it with their commits.
	var commits []deliveryview.GiteaCommit
	complete := true
	pick := -1
	for i, p := range prods {
		cs, done, listErr := deliveryview.CommitsNotIn(ctx, rt.Get, repo, main, p.Commit, unreleasedPages)
		if listErr != nil {
			answer("the commits main has that " + p.Deliverable + " lacks were not read: " + listErr.Error())
			return
		}
		if pick < 0 || furtherBehind(len(cs), done, len(commits), complete) {
			pick, commits, complete = i, cs, done
		}
	}
	out["prod"] = prods[pick]
	if len(prods) > 1 {
		out["prod_environments"] = prods
	}
	var runs []deliveryview.Run
	if rt.Landings != nil && len(commits) > 0 {
		shas := make([]string, len(commits))
		for i, c := range commits {
			shas[i] = c.SHA
		}
		if runs, err = rt.Landings(ctx, shas); err != nil {
			out["warning"] = "the landings were not read; each time is the commit date: " + err.Error()
			runs = nil
		}
	} else if rt.Landings == nil {
		out["warning"] = "the evidence ledger is not connected; each time is the commit date"
	}
	list := EnteredMain(commits, runs)
	var oldest *UnreleasedCommit
	for i := range list {
		if !list[i].EnteredMain.IsZero() {
			list[i].Waiting = int64(asOf.Sub(list[i].EnteredMain) / time.Second)
			if oldest == nil || list[i].EnteredMain.Before(oldest.EnteredMain) {
				oldest = &list[i]
			}
		}
	}
	out["count"] = len(list)
	out["complete"] = complete
	if !complete {
		out["count_note"] = "at least this many: the list stops at the pages read"
	}
	out["commits"] = list
	if oldest != nil {
		out["oldest"] = *oldest
	}
	gap := mainGap{main: main, prod: prods[pick].Commit, commits: list, complete: complete, oldest: oldest}
	out["places"] = gap.places(running, repo)
	if len(heads) > 0 {
		out["at"] = gap.at(heads)
	}
	writeRouteJSON(w, http.StatusOK, out)
}

// furtherBehind says whether a list of n commits (complete: all of them)
// is further behind main than one of m (all: complete): a list cut short at
// its bound is at least as long as any complete one.
func furtherBehind(n int, complete bool, m int, all bool) bool {
	if complete != all {
		return !complete
	}
	return n > m
}

func errOr(err error, none string) string {
	if err == nil {
		return none
	}
	return err.Error()
}

// LiveRuns are the pipeline's runs the cluster keeps, as the ready queue
// reads them: running or not, and when each was created.
func (w *Live) LiveRuns(ctx context.Context, pipeline string) ([]deliveryview.LiveRun, error) {
	runs, err := w.Runs(ctx, pipeline)
	if err != nil {
		return nil, err
	}
	now := time.Now()
	out := make([]deliveryview.LiveRun, len(runs))
	for i, r := range runs {
		out[i] = deliveryview.LiveRun{Name: r.Name, Pipeline: pipeline, Params: r.Params, Running: r.Status == RunRunning,
			Created: now.Add(-r.Age).UTC().Truncate(time.Second)}
	}
	return out, nil
}
