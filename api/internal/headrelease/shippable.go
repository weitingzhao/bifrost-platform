package headrelease

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// Whether a commit of the platform can go to PROD now, and if not, at which
// step it waits: on main, its full CI, its STG delivery, the release policy.
// Every line that pushed a ready/ branch polled these by a script of its own;
// this is the one read they share (the waiting half is the MCP's).
//
// What it reads: main and the commit list from Gitea; the full CI runs
// (ci-full-<sha12>-<date>, agentrt/landingci) and the STG deliveries from the
// cluster through the head-release world; the policy's judgement of the PROD
// request through Policy. It starts nothing, holds no window and writes
// nothing.

// The stages, in the order they are judged: the answer is the first that
// does not pass.
const (
	StageNotOnMain     = "not_on_main"
	StageCIFullPending = "ci_full_pending"
	StageCIFullRed     = "ci_full_red"
	StageSTGPending    = "stg_pending"
	StageSTGRed        = "stg_red"
	StagePolicyRefused = "policy_refused"
	StageShippable     = "shippable"
	// StageOnProd: PROD already runs a commit of main that holds it.
	StageOnProd = "on_prod"
	// StageNotFound: Gitea has no such commit (never pushed, or a typo).
	StageNotFound = "not_found"
	// StageUnknown: something was not read; detail says what.
	StageUnknown = "unknown"
)

// ShippableRepo is the one repository the read answers for: the PROD row
// whose release the policy may cover by itself is the platform's.
const ShippableRepo = "bifrost-platform"

const (
	// shippablePages bounds the commits of main read: 50 a page.
	shippablePages = 4
	// shippableTimeout bounds one read.
	shippableTimeout = 20 * time.Second
	// fullCIPipeline runs the platform's CI; its full runs carry the names
	// fullRunName matches (agentrt/landingci FullRunName).
	fullCIPipeline = "bifrost-ci-platform"
)

var (
	fullRunName   = regexp.MustCompile(`^ci-full-[0-9a-f]{12}-[0-9]{8}$`)
	commitPrefix  = regexp.MustCompile(`^[0-9a-f]{7,40}$`)
	fullCommit    = regexp.MustCompile(`^[0-9a-f]{40}$`)
	changeIDValue = regexp.MustCompile(`^I[0-9a-f]{40}$`)
)

// ShippablePolicy is the policy's judgement of the PROD request, as the
// policy gave it; WindowOnly says the release window is the only thing it
// names (none is open, or another holds it).
type ShippablePolicy struct {
	Covered       bool     `json:"covered"`
	NeedsApproval bool     `json:"needs_approval"`
	Reasons       []string `json:"reasons"`
	WindowOnly    bool     `json:"window_only"`
}

// Shippable is the answer.
type Shippable struct {
	Repo     string `json:"repo"`
	Commit   string `json:"commit"`
	ChangeID string `json:"change_id,omitempty"`
	Stage    string `json:"stage"`
	// ShippableRevision is the newest commit of main that holds Commit, whose
	// full CI succeeded and whose STG delivery succeeded; UIRevision the ui
	// that delivery ran with.
	ShippableRevision string `json:"shippable_revision,omitempty"`
	UIRevision        string `json:"ui_revision,omitempty"`
	// ProdRevision is what PROD runs, when Stage is on_prod.
	ProdRevision string           `json:"prod_revision,omitempty"`
	Policy       *ShippablePolicy `json:"policy,omitempty"`
	Detail       string           `json:"detail"`
	ReadAt       time.Time        `json:"read_at"`
}

// ShippablePolicyCheck judges a start of pipeline at revision with params
// beside it, the way GET /delivery/pipelines/{name}/policy-check does (who
// is the requester; empty, the window clause names it).
type ShippablePolicyCheck func(ctx context.Context, pipeline, revision, who string, params map[string]string) (releasepolicy.CheckAnswer, error)

// ShippableRoute is GET /api/v1/delivery/shippable?repo=bifrost-platform&
// commit=<sha or ≥7 prefix> | change_id=I<40 hex>[&who=]. Read-only;
// viewer and above.
type ShippableRoute struct {
	// Now is the clock; nil is time.Now.
	Now func() time.Time
	// World is the head-release world (the cluster's runs); nil when the
	// delivery service or the evidence ledger is not connected.
	World func() *Live
	// Get reads Gitea's API; nil means not wired.
	Get deliveryview.GiteaGet
	// Policy is the release policy's judgement; nil when no policy is wired.
	Policy ShippablePolicyCheck
}

func (rt ShippableRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	repo := strings.TrimSpace(q.Get("repo"))
	commit := strings.ToLower(strings.TrimSpace(q.Get("commit")))
	changeID := strings.TrimSpace(q.Get("change_id"))
	switch {
	case repo != ShippableRepo:
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": "repo must be " + ShippableRepo + ": only the platform's PROD is read so far"})
		return
	case (commit == "") == (changeID == ""):
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": "name exactly one of commit or change_id"})
		return
	case commit != "" && !commitPrefix.MatchString(commit):
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": "commit is a commit id: 7 to 40 lowercase hex"})
		return
	case changeID != "" && !changeIDValue.MatchString(changeID):
		writeRouteJSON(w, http.StatusBadRequest, map[string]string{"error": "change_id is I followed by 40 lowercase hex"})
		return
	}
	now := rt.Now
	if now == nil {
		now = time.Now
	}
	ctx, cancel := context.WithTimeout(r.Context(), shippableTimeout)
	defer cancel()
	out := rt.read(ctx, commit, changeID, strings.TrimSpace(q.Get("who")))
	out.ReadAt = now().UTC().Truncate(time.Second)
	writeRouteJSON(w, http.StatusOK, out)
}

// read judges the commit (or the commit of main carrying changeID) at this
// moment.
func (rt ShippableRoute) read(ctx context.Context, commit, changeID, who string) Shippable {
	out := Shippable{Repo: ShippableRepo, Commit: commit, ChangeID: changeID}
	unknown := func(format string, args ...any) Shippable {
		out.Stage, out.Detail = StageUnknown, fmt.Sprintf(format, args...)
		return out
	}
	var world *Live
	if rt.World != nil {
		world = rt.World()
	}
	if world == nil || rt.Get == nil {
		return unknown("the delivery service, the evidence ledger or the Gitea reader is not connected")
	}
	table, _, err := LoadTable()
	if err != nil {
		return unknown("the deliverables table: %v", err)
	}
	prodRow, stgRow := ProdRows(table)
	if prodRow == nil || stgRow == nil || ProdRepo(prodRow) != ShippableRepo {
		return unknown("deliverables.yaml has no %s row fed by %s for %s", ProdRowName, ProdSourceName, ShippableRepo)
	}
	main, err := deliveryview.ReadBranchHead(ctx, rt.Get, ShippableRepo, "main")
	if err != nil {
		return unknown("main of %s was not read: %v", ShippableRepo, err)
	}

	// The commit and the commits of main that hold it, newest first.
	var holders []string
	complete := true
	if changeID != "" {
		log, done, err := mainLog(ctx, rt.Get, ShippableRepo, main, shippablePages)
		if err != nil {
			return unknown("the commits of main were not read: %v", err)
		}
		for i, c := range log {
			if deliveryview.ChangeID(c.Message) == changeID {
				out.Commit = c.SHA
				for _, h := range log[:i+1] {
					holders = append(holders, h.SHA)
				}
				break
			}
		}
		if out.Commit == "" {
			out.Stage = StageNotOnMain
			out.Detail = fmt.Sprintf("no commit among the newest %d of main (%s) carries Change-Id %s", len(log), short(main), changeID)
			if done {
				out.Detail = fmt.Sprintf("no commit of main (%s) carries Change-Id %s", short(main), changeID)
			}
			return out
		}
	} else {
		if !fullCommit.MatchString(commit) {
			full, err := resolveCommit(ctx, rt.Get, ShippableRepo, commit)
			if giteaNotFound(err) {
				out.Stage, out.Detail = StageNotFound, fmt.Sprintf("%s has no commit %s; it was never pushed, or the id is mistyped", ShippableRepo, commit)
				return out
			}
			if err != nil {
				return unknown("commit %s of %s was not read: %v", commit, ShippableRepo, err)
			}
			out.Commit = full
		}
		lacks, _, err := deliveryview.CommitsNotIn(ctx, rt.Get, ShippableRepo, out.Commit, main, 1)
		if giteaNotFound(err) {
			out.Stage, out.Detail = StageNotFound, fmt.Sprintf("%s has no commit %s; it was never pushed, or the id is mistyped", ShippableRepo, short(out.Commit))
			return out
		}
		if err != nil {
			return unknown("whether main (%s) holds %s was not read: %v", short(main), short(out.Commit), err)
		}
		if len(lacks) > 0 {
			out.Stage = StageNotOnMain
			out.Detail = fmt.Sprintf("%s is not on main of %s (main is %s); push it to ready/ and wait for the landing", short(out.Commit), ShippableRepo, short(main))
			return out
		}
		newer, done, err := deliveryview.CommitsNotIn(ctx, rt.Get, ShippableRepo, main, out.Commit, shippablePages)
		if err != nil {
			return unknown("the commits of main after %s were not read: %v", short(out.Commit), err)
		}
		complete = done
		for _, c := range newer {
			holders = append(holders, c.SHA)
		}
		holders = append(holders, out.Commit)
	}

	// Already on PROD: the newest successful PROD delivery runs a commit of
	// main that holds it. Waiting for anything else would never end.
	prodRuns, err := world.Runs(ctx, prodRow.Pipeline)
	if err != nil {
		return unknown("the runs of %s were not read: %v", prodRow.Pipeline, err)
	}
	for _, run := range prodRuns { // newest first
		if run.Status != RunSucceeded || run.Params["revision"] == "" {
			continue
		}
		for _, h := range holders {
			if h == run.Params["revision"] {
				out.Stage, out.ProdRevision = StageOnProd, h
				out.Detail = fmt.Sprintf("PROD runs %s (%s), which holds %s", short(h), run.Name, short(out.Commit))
				return out
			}
		}
		break
	}

	fullRuns, err := world.Runs(ctx, fullCIPipeline)
	if err != nil {
		return unknown("the runs of %s were not read: %v", fullCIPipeline, err)
	}
	stgRuns, err := world.Runs(ctx, stgRow.Pipeline)
	if err != nil {
		return unknown("the runs of %s were not read: %v", stgRow.Pipeline, err)
	}
	full := map[string]Run{}
	for _, run := range fullRuns { // newest first: the first of a revision is its newest
		if rev := run.Params["revision"]; fullRunName.MatchString(run.Name) && rev != "" {
			if _, seen := full[rev]; !seen {
				full[rev] = run
			}
		}
	}
	stg := map[string]Run{}
	for _, run := range stgRuns {
		if rev := run.Params["revision"]; rev != "" {
			if _, seen := stg[rev]; !seen {
				stg[rev] = run
			}
		}
	}
	unread := ""
	if !complete {
		unread = fmt.Sprintf(" (only the newest %d commits of main after it were read)", len(holders)-1)
	}

	for _, h := range holders {
		if full[h].Status == RunSucceeded && stg[h].Status == RunSucceeded {
			out.ShippableRevision = h
			break
		}
	}
	if out.ShippableRevision == "" {
		pick := ""
		for _, h := range holders {
			if _, ok := full[h]; ok {
				pick = h
				break
			}
		}
		if pick == "" {
			out.Stage = StageCIFullPending
			out.Detail = fmt.Sprintf("no full CI run (ci-full-<sha12>-<date>) of %s or of a newer commit of main yet%s", short(out.Commit), unread)
			return out
		}
		run := full[pick]
		switch run.Status {
		case RunRunning:
			out.Stage, out.Detail = StageCIFullPending, fmt.Sprintf("full CI %s of %s is running", run.Name, short(pick))
			return out
		case RunFailed:
			out.Stage, out.Detail = StageCIFullRed, fmt.Sprintf("full CI %s of %s failed; a newer commit of main with a green full CI ships it", run.Name, short(pick))
			return out
		}
		delivery, ok := stg[pick]
		switch {
		case !ok:
			out.Stage, out.Detail = StageSTGPending, fmt.Sprintf("full CI %s of %s succeeded; no %s run of it yet", run.Name, short(pick), stgRow.Pipeline)
		case delivery.Status == RunFailed:
			out.Stage, out.Detail = StageSTGRed, fmt.Sprintf("STG delivery %s of %s failed", delivery.Name, short(pick))
		default:
			out.Stage, out.Detail = StageSTGPending, fmt.Sprintf("STG delivery %s of %s is running", delivery.Name, short(pick))
		}
		return out
	}

	// The PROD request a seat would send: the shippable revision and, beside
	// it, what its STG delivery ran of the repositories tested with it.
	delivery := stg[out.ShippableRevision]
	beside := map[string]string{}
	for _, c := range prodRow.Commits {
		if c.TestedWith != "" && delivery.Params[c.Param] != "" {
			beside[c.Param] = delivery.Params[c.Param]
		}
	}
	out.UIRevision = beside["uiRevision"]
	if rt.Policy == nil {
		return unknown("the release policy is not wired")
	}
	answer, err := rt.Policy(ctx, prodRow.Pipeline, out.ShippableRevision, who, beside)
	if err == nil {
		err = ctx.Err()
	}
	if err != nil {
		return unknown("the release policy's judgement of %s at %s was not read: %v", prodRow.Pipeline, short(out.ShippableRevision), err)
	}
	p := &ShippablePolicy{Covered: answer.Covered, NeedsApproval: answer.NeedsApproval, Reasons: answer.Reasons}
	if p.Reasons == nil {
		p.Reasons = []string{}
	}
	p.WindowOnly = !p.Covered && len(p.Reasons) > 0
	for _, reason := range p.Reasons {
		if !strings.HasPrefix(reason, policyWindowReason) {
			p.WindowOnly = false
		}
	}
	out.Policy = p
	ship := fmt.Sprintf("%s (full CI %s, STG %s)", short(out.ShippableRevision), full[out.ShippableRevision].Name, delivery.Name)
	switch {
	case p.Covered:
		out.Stage, out.Detail = StageShippable, "the policy covers "+prodRow.Pipeline+" at "+ship
	case p.WindowOnly:
		out.Stage, out.Detail = StageShippable, "the policy covers "+prodRow.Pipeline+" at "+ship+" once the release window is held: "+strings.Join(p.Reasons, "; ")
	default:
		out.Stage, out.Detail = StagePolicyRefused, "the policy does not cover "+prodRow.Pipeline+" at "+ship+": "+strings.Join(p.Reasons, "; ")
	}
	return out
}

// giteaNotFound: Gitea answered that the commit does not exist (404, or
// 422 for an id it cannot resolve).
func giteaNotFound(err error) bool {
	return err != nil && (strings.Contains(err.Error(), "HTTP 404") || strings.Contains(err.Error(), "HTTP 422"))
}

// resolveCommit reads the full id of a commit prefix from Gitea.
func resolveCommit(ctx context.Context, get deliveryview.GiteaGet, repo, prefix string) (string, error) {
	body, err := get(ctx, url.PathEscape(repo)+"/git/commits/"+url.PathEscape(prefix)+"?stat=false&files=false&verification=false", 1<<20)
	if err != nil {
		return "", err
	}
	var c struct {
		SHA string `json:"sha"`
	}
	if err := json.Unmarshal(body, &c); err != nil {
		return "", fmt.Errorf("gitea: %s commit %s: %w", repo, prefix, err)
	}
	if !fullCommit.MatchString(c.SHA) || !strings.HasPrefix(c.SHA, prefix) {
		return "", fmt.Errorf("gitea: %s commit %s: answered %q", repo, prefix, c.SHA)
	}
	return c.SHA, nil
}

// mainLog lists the commits of head, newest first, at most maxPages pages;
// complete is false when there were more.
func mainLog(ctx context.Context, get deliveryview.GiteaGet, repo, head string, maxPages int) (out []deliveryview.GiteaCommit, complete bool, err error) {
	for page := 1; page <= maxPages; page++ {
		q := url.Values{}
		q.Set("sha", head)
		q.Set("limit", "50")
		q.Set("page", strconv.Itoa(page))
		q.Set("stat", "false")
		q.Set("files", "false")
		q.Set("verification", "false")
		body, err := get(ctx, url.PathEscape(repo)+"/commits?"+q.Encode(), 8<<20)
		if err != nil {
			return nil, false, err
		}
		var rows []struct {
			SHA    string `json:"sha"`
			Commit struct {
				Message string `json:"message"`
			} `json:"commit"`
		}
		if err := json.Unmarshal(body, &rows); err != nil {
			return nil, false, fmt.Errorf("gitea: %s commits: %w", repo, err)
		}
		for _, r := range rows {
			out = append(out, deliveryview.GiteaCommit{SHA: r.SHA, Message: r.Commit.Message})
		}
		if len(rows) < 50 {
			return out, true, nil
		}
	}
	return out, false, nil
}
