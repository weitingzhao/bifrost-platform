package unitexec

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// Units as the platform runs them (CI design v4, landing stage 2 block 2-C).
//
// Advance takes a commit one step: it computes the plan, and for every
// task the ledger has no verdict on it creates the TaskRuns that are not
// there yet, and once more the one whose first run the cluster lost. A run is
// named by its plan and number, so advancing twice starts nothing twice.
// ReceiveUnits records every unit TaskRun that finished and writes a row of
// evidence for each task whose parts add up to a verdict.
//
// Who calls Advance is another layer (ISSUE-74: a push event,
// with a slow poll behind it) and is not written yet. Until then an agent
// asks through POST /api/v1/units/evidence, and the receiving pass runs.
//
// UNIT_DISPATCH is off (the default: nothing is created), shadow or on (both
// create; what a gate does with the result is not this file's). A platform
// that may not create TaskRuns (STG) still receives: it sees the same runs.
const (
	DispatchEnv     = "UNIT_DISPATCH"
	NodeSelectorEnv = "UNIT_NODE_SELECTOR"
	MaxRunningEnv   = "UNIT_MAX_RUNNING"
	GiteaBaseEnv    = "UNIT_GITEA_BASE"

	MaxRunningDefault = 12
	GiteaBaseDefault  = "http://gitea.cicd.svc.cluster.local:3000/bifrost"
	// ContinueWindow: the receiving pass takes a commit a step further
	// while its newest unit run is younger than this, so the runs put off
	// for want of room start as room comes, and the one retry of a lost run
	// starts. A commit that has started nothing for this long is done or
	// stuck, and is left until someone asks again.
	ContinueWindow = 20 * time.Minute
)

type Config struct {
	Mode         string
	NodeSelector map[string]string
	// Hosts are the values of HostLabel a unit's node may have; none asks nothing.
	HostLabel  string
	Hosts      []string
	MaxRunning int
	GiteaBase  string
	Namespace  string
	// RerunRed runs the tasks whose verdict is red too. A red task is not run
	// again otherwise: a failure that was chance stays red until its inputs change.
	RerunRed bool
}

func ConfigFromEnv(namespace string) Config {
	cfg := Config{Mode: "off", MaxRunning: MaxRunningDefault, GiteaBase: GiteaBaseDefault, Namespace: namespace}
	switch v := strings.ToLower(strings.TrimSpace(os.Getenv(DispatchEnv))); v {
	case "", "off":
	case "shadow", "on":
		cfg.Mode = v
	default:
		slog.Error("units: "+DispatchEnv+" is not off, shadow or on; off holds", "value", v)
	}
	if v := strings.TrimSpace(os.Getenv(NodeSelectorEnv)); v != "" {
		if key, value, ok := strings.Cut(v, "="); ok && key != "" && value != "" && !strings.ContainsAny(v, ", ") {
			cfg.NodeSelector = map[string]string{key: value}
		} else {
			slog.Error("units: "+NodeSelectorEnv+" is not one key=value; no selector is set", "value", v)
		}
	}
	if v := strings.TrimSpace(os.Getenv(MaxRunningEnv)); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 1 && n <= 200 {
			cfg.MaxRunning = n
		} else {
			slog.Error("units: "+MaxRunningEnv+" is not a number from 1 to 200; the default holds", "value", v)
		}
	}
	if v := strings.TrimSpace(os.Getenv(GiteaBaseEnv)); v != "" {
		cfg.GiteaBase = v
	}
	return cfg
}

// Cluster is the cluster as units need it.
type Cluster interface {
	// List returns the unit TaskRuns; plan "" is all of them.
	List(ctx context.Context, plan string) ([]TaskRun, error)
	// Create creates one; false when a run of that name is there already.
	Create(ctx context.Context, obj map[string]any) (bool, error)
}

type TreesFunc func(ctx context.Context, repo, commit string) (*unitplan.Tree, error)

// Advanced is what one step did.
type Advanced struct {
	Repo   string `json:"repo"`
	Commit string `json:"commit"`
	Plan   string `json:"plan"`
	Mode   string `json:"mode"`
	// Tasks of the plan; ToRun of them have no verdict in the ledger.
	Tasks int `json:"tasks"`
	ToRun int `json:"to_run"`
	// Runs of ToRun's tasks: created now, there already, put off because
	// MaxRunning runs are going, retried now after the cluster lost them.
	Created  []string `json:"created"`
	Present  int      `json:"present"`
	Deferred int      `json:"deferred"`
	Retried  []string `json:"retried"`
	// Refused: tasks the plan cannot dispatch, each with why. Lost: runs the
	// cluster lost twice.
	Refused []string `json:"refused"`
	Lost    []string `json:"lost"`
}

// dispatchMu makes Advance's count of the runs going and its creates one
// step for every Advance of this process (TD-570).
var dispatchMu sync.Mutex

func Advance(ctx context.Context, db eventlog.DB, trees TreesFunc, cl Cluster, cfg Config, repo, commit, tier string) (Advanced, error) {
	out := Advanced{Repo: repo, Commit: commit, Mode: cfg.Mode, Created: []string{}, Retried: []string{}, Refused: []string{}, Lost: []string{}}
	if cfg.Mode == "off" {
		return out, fmt.Errorf("units: dispatch is off on this platform (%s)", DispatchEnv)
	}
	plan, err := unitplan.BuildFrom(ctx, trees, repo, commit)
	if err != nil {
		return out, err
	}
	out.Plan, out.Tasks = PlanID(plan), len(plan.Units)
	// The tasks the ledger has no verdict on (with RerunRed the red ones too), with their first job number
	// and number of parts; asked before the cluster is, outside the lock.
	type pending struct {
		u            unitplan.PlannedTask
		first, parts int
	}
	var toRun []pending
	seq := 0
	for _, u := range plan.Units {
		parts := u.Shards
		if parts < 1 {
			parts = 1
		}
		first := seq
		seq += parts
		rows, err := evidence.EvidenceByKey(ctx, db, repo, u.Unit, u.Task, u.Key)
		if err != nil {
			return out, err
		}
		verdict := evidence.EvidenceVerdict(rows)
		if verdict == evidence.EvidenceGreen || verdict == evidence.EvidenceRed && !cfg.RerunRed {
			continue
		}
		toRun = append(toRun, pending{u: u, first: first, parts: parts})
	}
	out.ToRun = len(toRun)
	// Counting the runs going and creating more is one step in this process
	// (TD-570): two commits advanced at once would otherwise each read the
	// same room and both fill it. Another process dispatching against the
	// same cluster is not held by this lock.
	dispatchMu.Lock()
	defer dispatchMu.Unlock()
	all, err := cl.List(ctx, "")
	if err != nil {
		return out, err
	}
	byName := map[string]TaskRun{}
	running := 0
	for _, tr := range all {
		if tr.Metadata.Labels[LabelPlan] == out.Plan {
			byName[tr.Metadata.Name] = tr
		}
		if !Finished(tr) {
			running++
		}
	}
	for _, p := range toRun {
		u, first, parts := p.u, p.first, p.parts
		for i := 0; i < parts; i++ {
			job := Job{Plan: plan, Task: u, ShardIndex: i, ShardTotal: parts, Attempt: 1, Seq: first + i, Tier: tier,
				GiteaBase: cfg.GiteaBase, NodeSelector: cfg.NodeSelector, HostLabel: cfg.HostLabel, Hosts: cfg.Hosts, Namespace: cfg.Namespace}
			retry := false
			if tr, ok := byName[RunName(out.Plan, job.Seq, 1)]; ok {
				row, done, rerr := Receive(tr)
				if rerr != nil || !done || row.Class != evidence.UnitRunInfra {
					out.Present++
					continue
				}
				second := RunName(out.Plan, job.Seq, 2)
				if tr2, ok := byName[second]; ok {
					if row2, done2, rerr2 := Receive(tr2); rerr2 == nil && done2 && row2.Class == evidence.UnitRunInfra {
						out.Lost = append(out.Lost, second)
					} else {
						out.Present++
					}
					continue
				}
				job.Attempt, retry = 2, true
			}
			obj, err := TaskRunFor(job)
			if err != nil {
				if i == 0 {
					out.Refused = append(out.Refused, err.Error())
				}
				continue
			}
			if running >= cfg.MaxRunning {
				out.Deferred++
				continue
			}
			created, err := cl.Create(ctx, obj)
			if err != nil {
				return out, fmt.Errorf("units: creating %s: %w", RunName(out.Plan, job.Seq, job.Attempt), err)
			}
			if !created {
				// A run of that name is there. It is this job's only when it
				// carries this plan's whole id (TD-573); a run of another
				// plan under the name is a clash, not this job done.
				name := RunName(out.Plan, job.Seq, job.Attempt)
				mine, err := cl.List(ctx, out.Plan)
				if err != nil {
					return out, err
				}
				present := false
				for _, tr := range mine {
					present = present || tr.Metadata.Name == name && tr.Metadata.Labels[LabelPlan] == out.Plan
				}
				if present {
					out.Present++
				} else {
					out.Refused = append(out.Refused, fmt.Sprintf("unitexec: %s %s: the run name %s is taken by another plan's run", u.Unit, u.Task, name))
				}
				continue
			}
			running++
			name := RunName(out.Plan, job.Seq, job.Attempt)
			if retry {
				out.Retried = append(out.Retried, name)
			} else {
				out.Created = append(out.Created, name)
			}
		}
	}
	return out, nil
}

// Receiver keeps what the receiving pass has settled, so a pass does not
// compute a plan again for a task it already wrote.
type Receiver struct {
	mu      sync.Mutex
	settled map[string]bool
	// waiting: commits (repo NUL commit) whose last advance left a task
	// waiting for room or a node, with their tier. Kept in this process
	// only: after a restart such a commit is advanced again while one of
	// its runs is going or was active within ContinueWindow.
	waiting map[string]string
}

// AdvanceFunc takes a commit one step for the receiving pass; wait is true
// when it left a task of the commit waiting (for room under MaxRunning, or
// for a node), so the pass advances that commit again next time.
type AdvanceFunc func(ctx context.Context, repo, commit, tier string) (wait bool, err error)

// ReceiveUnits records the finished unit TaskRuns and writes the evidence of
// the tasks they settle. advance, when set, is called for each commit that
// still has a task not done (TD-571): one of its runs is going, its last
// advance left a task waiting, or one of its runs was created or finished
// within ContinueWindow (a run that just finished may need its retry).
// Advancing is harmless when nothing is left to start, and it is how runs put
// off for want of room and the retry of a lost run get started without anyone
// asking again. (A commit all of whose runs were put off by the route has no
// run to be seen by, and waits for the next request: the route's answer says
// how many were put off.)
func (u *Receiver) ReceiveUnits(ctx context.Context, db eventlog.DB, trees TreesFunc, cl Cluster, advance AdvanceFunc, now time.Time) (recorded, written int, err error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if u.settled == nil {
		u.settled = map[string]bool{}
	}
	if u.waiting == nil {
		u.waiting = map[string]string{}
	}
	all, err := cl.List(ctx, "")
	if err != nil {
		return 0, 0, err
	}
	type group struct {
		rows   []evidence.UnitRun
		latest time.Time
		tier   string
		open   bool
	}
	groups := map[string]*group{}
	var errs []string
	for _, tr := range all {
		row, done, rerr := Receive(tr)
		if rerr != nil {
			errs = append(errs, rerr.Error())
			continue
		}
		key := strings.Join([]string{row.Repo, row.Unit, row.Task, row.InputKey, row.CommitSHA}, "\x00")
		g := groups[key]
		if g == nil {
			g = &group{tier: tr.Metadata.Labels[LabelTier]}
			groups[key] = g
		}
		if tr.Metadata.CreationTimestamp != nil && tr.Metadata.CreationTimestamp.After(g.latest) {
			g.latest = *tr.Metadata.CreationTimestamp
		}
		if tr.Status.CompletionTime != nil && tr.Status.CompletionTime.After(g.latest) {
			g.latest = *tr.Status.CompletionTime
		}
		if !done {
			g.open = true
			g.rows = append(g.rows, evidence.UnitRun{ShardIndex: row.ShardIndex, ShardTotal: row.ShardTotal, Attempt: row.Attempt, Class: "running", RunName: row.RunName})
			continue
		}
		wrote, werr := evidence.RecordUnitRun(ctx, db, row)
		if werr != nil {
			errs = append(errs, fmt.Sprintf("unit run %s: %v", row.RunName, werr))
			continue
		}
		if wrote {
			recorded++
		}
		g.rows = append(g.rows, row)
	}
	keys := make([]string, 0, len(groups))
	for key := range groups {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	type commitSeen struct {
		latest time.Time
		tier   string
		open   bool
	}
	commits := map[string]commitSeen{}
	// plans: a commit's plan is computed once a pass, whatever the number of
	// its tasks that settle in it (nil: it could not be computed this pass).
	plans := map[string]*unitplan.Plan{}
	for _, key := range keys {
		g := groups[key]
		if parts := strings.Split(key, "\x00"); len(parts) == 5 {
			ck := parts[0] + "\x00" + parts[4]
			seen := commits[ck]
			if g.latest.After(seen.latest) {
				seen.latest, seen.tier = g.latest, g.tier
			}
			seen.open = seen.open || g.open
			commits[ck] = seen
		}
		if u.settled[key] {
			continue
		}
		var finished []evidence.UnitRun
		pending := false
		for _, r := range g.rows {
			if r.Class == "running" {
				pending = true
			} else {
				finished = append(finished, r)
			}
		}
		s := Settle(finished)
		head := s.Head
		if s.Verdict == "" || s.Verdict == evidence.UnitRunPassed && pending {
			continue
		}
		// A task the ledger already has a verdict on needs nothing more: the
		// row was written by an earlier pass or another process. Asked first,
		// because the plan of a commit is the dear part (after a restart
		// every retained run is unsettled; PROD 2026-11-13: one plan a task
		// made a pass take minutes, and nothing was started meanwhile).
		if before, lerr := evidence.EvidenceByKey(ctx, db, head.Repo, head.Unit, head.Task, head.InputKey); lerr != nil {
			errs = append(errs, lerr.Error())
			continue
		} else if evidence.EvidenceVerdict(before) != evidence.EvidenceNone {
			u.settled[key] = true
			continue
		}
		planKey := head.Repo + "\x00" + head.CommitSHA
		plan, seen := plans[planKey]
		if !seen {
			built, perr := unitplan.BuildFrom(ctx, trees, head.Repo, head.CommitSHA)
			if perr != nil {
				errs = append(errs, fmt.Sprintf("plan of %s %s: %v", head.Repo, head.CommitSHA, perr))
				built = nil
			}
			plans[planKey], plan = built, built
		}
		if plan == nil {
			continue
		}
		var task *unitplan.PlannedTask
		for i := range plan.Units {
			if p := &plan.Units[i]; p.Unit == head.Unit && p.Task == head.Task && p.Key == head.InputKey {
				task = p
			}
		}
		if task == nil {
			// The run names a key the commit's plan does not have: its
			// result is of other content than the ledger would say.
			errs = append(errs, fmt.Sprintf("unit run %s: its key is not in the plan of %s; no evidence written", head.RunName, head.CommitSHA))
			u.settled[key] = true
			continue
		}
		inputs, merr := json.Marshal(task.Inputs) // the bytes unitplan.Hash hashed
		if merr != nil {
			errs = append(errs, merr.Error())
			continue
		}
		completed := now
		if head.CompletedAt != nil {
			completed = *head.CompletedAt
		}
		row, eerr := evidence.UnitEvidenceRow(evidence.UnitEvidence{Repo: head.Repo, Unit: head.Unit, Task: head.Task, InputKey: head.InputKey, Inputs: inputs,
			Passed: s.Verdict == evidence.UnitRunPassed, Commit: head.CommitSHA, Tree: plan.Tree, RunName: head.RunName, RunUID: head.RunUID,
			CompletedAt: completed, FailedTests: s.FailedTests, FailClass: s.FailClass, Runs: s.Runs})
		if eerr != nil {
			errs = append(errs, eerr.Error())
			continue
		}
		n, werr := evidence.RecordEvidence(ctx, db, []evidence.EvidenceRow{row})
		if werr != nil {
			errs = append(errs, werr.Error())
			continue
		}
		written += n
		u.settled[key] = true
	}
	if advance != nil {
		due := map[string]string{}
		for key, tier := range u.waiting {
			due[key] = tier
		}
		for key, seen := range commits {
			if seen.open || now.Sub(seen.latest) < ContinueWindow {
				if _, ok := due[key]; !ok || seen.tier != "" {
					due[key] = seen.tier
				}
			}
		}
		dueKeys := make([]string, 0, len(due))
		for key := range due {
			dueKeys = append(dueKeys, key)
		}
		sort.Strings(dueKeys)
		for _, key := range dueKeys {
			repo, commit, _ := strings.Cut(key, "\x00")
			wait, aerr := advance(ctx, repo, commit, due[key])
			if aerr != nil {
				errs = append(errs, aerr.Error())
			}
			if wait {
				u.waiting[key] = due[key]
			} else if aerr == nil {
				delete(u.waiting, key)
			}
		}
	}
	if len(errs) > 0 {
		err = fmt.Errorf("units: %s", strings.Join(errs, "; "))
	}
	return recorded, written, err
}

// FuncCluster is Cluster over the two calls the caller makes of the cluster (the delivery service, for the platform).
type FuncCluster struct {
	ListFn   func(ctx context.Context, label, selector string) ([]map[string]any, error)
	CreateFn func(ctx context.Context, obj map[string]any) (bool, error)
}

func (d FuncCluster) List(ctx context.Context, plan string) ([]TaskRun, error) {
	selector := ""
	if plan != "" {
		selector = LabelPlan + "=" + plan
	}
	items, err := d.ListFn(ctx, LabelPlan, selector)
	if err != nil {
		return nil, err
	}
	out := make([]TaskRun, 0, len(items))
	for _, item := range items {
		raw, err := json.Marshal(item)
		if err != nil {
			return nil, err
		}
		var tr TaskRun
		if err = json.Unmarshal(raw, &tr); err != nil {
			return nil, err
		}
		out = append(out, tr)
	}
	return out, nil
}

func (d FuncCluster) Create(ctx context.Context, obj map[string]any) (bool, error) {
	return d.CreateFn(ctx, obj)
}

// ErrNoNode says no node can take the units now. It is a wait, not a failure: unit
// runs wait for a node, nothing depends on them, and since 2026-11-19 the database
// nodes stop taking them after writing too much (the controller alerted on four
// such passes in a row).
var ErrNoNode = errors.New("no node for the units")

// PlacedConfig is the dispatch configuration with the nodes the units may
// go to now, read from the node profiles; a slow disk is refused, not fallen back to
// (two tasks timed out on ubt-k3s-05 on 2026-11-18). A platform without node
// metrics keeps what its environment says. place says where the units may
// go (the hosts, why when there are none, whether the profiles measured them);
// hostLabel is the node label that names a host. The scheduler spreads them: one
// node for a whole batch ran it out of memory on 2026-12-10, two others idle.
func PlacedConfig(ctx context.Context, namespace, hostLabel string, place func(ctx context.Context) (hosts []string, why string, measured bool)) (Config, error) {
	cfg := ConfigFromEnv(namespace)
	hosts, why, measured := place(ctx)
	if !measured {
		return cfg, nil
	}
	if len(hosts) == 0 {
		return cfg, fmt.Errorf("%w: %s", ErrNoNode, why)
	}
	cfg.NodeSelector, cfg.HostLabel, cfg.Hosts = nil, hostLabel, hosts
	return cfg, nil
}

// RunsDeps is what the receiving pass stands on: each is read when the pass
// runs, as the database and the delivery service are set after the routes
// mount. DB returns nil when the ledger is not connected.
type RunsDeps struct {
	DB        func() eventlog.DB
	Trees     func() TreesFunc
	Cluster   func() Cluster
	Namespace func() string
	// Placed is the dispatch configuration with the nodes the units may go to now.
	Placed func(ctx context.Context) (Config, error)
}

// RunsSource has the controller record finished unit tasks at its pipeline
// interval. With dispatch on, a commit whose part the cluster lost once is
// advanced again from there.
func RunsSource(d RunsDeps) func(context.Context) error {
	recv := &Receiver{}
	return func(ctx context.Context) error {
		db := d.DB()
		if db == nil {
			return nil
		}
		trees, cl := d.Trees(), Cluster(newPassCluster(d.Cluster()))
		cfg := ConfigFromEnv(d.Namespace())
		var advance AdvanceFunc
		if cfg.Mode != "off" {
			where := &passPlacement{placed: d.Placed}
			advance = func(ctx context.Context, repo, commit, tier string) (bool, error) {
				placed, err := where.get(ctx)
				if errors.Is(err, ErrNoNode) {
					slog.Info("units: waiting for a node", "repo", repo, "commit", commit, "why", err)
					return true, nil
				}
				if err != nil {
					return false, err
				}
				out, err := Advance(ctx, db, trees, cl, placed, repo, commit, tier)
				if len(out.Created) > 0 {
					where.forget()
				}
				return out.Deferred > 0, err
			}
		}
		recorded, written, err := recv.ReceiveUnits(ctx, db, trees, cl, advance, time.Now())
		if recorded > 0 || written > 0 {
			slog.Info("units: recorded finished unit tasks", "runs", recorded, "evidence", written)
		}
		return err
	}
}

// EvidenceSources is what one request of the evidence-request route stands on.
type EvidenceSources struct {
	DB        eventlog.DB
	Trees     TreesFunc
	Cluster   Cluster
	Namespace string
}

// EvidenceRoute is POST /api/v1/units/evidence {repo, commit}: have the
// platform run what the ledger has no verdict on for this commit (operator,
// tier B). The answer is what this call started; the results arrive in the
// ledger as the runs finish (GET /api/v1/units/plan shows them). The checks of
// a request's names are the caller's; Sources says, per request, what to use
// (ok false: this platform has no ledger); Placed is the dispatch
// configuration with the node the units go to now.
type EvidenceRoute struct {
	RepoOK, CommitOK func(string) bool
	Sources          func() (EvidenceSources, bool)
	Placed           func(ctx context.Context) (Config, error)
}

func (e EvidenceRoute) writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// wall: units.evidence.dispatch_off law: LAW-16 一 guards: a platform whose unit dispatch is off (STG) creating unit TaskRuns, so the shared cicd cluster runs one commit's units from one platform only revoke: when dispatch is placed per cluster rather than per platform reviewed: 2026-12-02 basis: wall_blocks
func (e EvidenceRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Repo   string `json:"repo"`
		Commit string `json:"commit"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&body); err != nil {
		e.writeJSON(w, http.StatusBadRequest, map[string]string{"error": "the body is {repo, commit}"})
		return
	}
	repo, commit := strings.TrimSpace(body.Repo), strings.TrimSpace(body.Commit)
	if !e.RepoOK(repo) || strings.HasSuffix(repo, ".git") || !e.CommitOK(commit) {
		e.writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repo is a repository name and commit a 40-character lowercase SHA"})
		return
	}
	src, ok := e.Sources()
	if !ok {
		e.writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the evidence ledger is not available on this platform"})
		return
	}
	cfg := ConfigFromEnv(src.Namespace)
	if cfg.Mode == "off" {
		wallrefusal.Mark(r.Context(), "units.evidence.dispatch_off")
		e.writeJSON(w, http.StatusConflict, map[string]string{"error": "unit dispatch is off on this platform (" + DispatchEnv + ")"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 150*time.Second)
	defer cancel()
	cfg, err := e.Placed(ctx)
	if err != nil {
		e.writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	out, err := Advance(ctx, src.DB, src.Trees, src.Cluster, cfg, repo, commit, "branch")
	if err != nil {
		e.writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "partial": out})
		return
	}
	e.writeJSON(w, http.StatusOK, out)
}
