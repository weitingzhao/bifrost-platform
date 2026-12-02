package headrelease

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

// What each environment runs, read for the delivery page: per environment,
// the commits the delivery that put them there shipped (RunningOf); and for
// one commit of one repository, whether main and each environment have it
// (ReachOf). Both read the world each time and keep nothing.
//
// Where an environment is read from, first that answers:
//   - the release records (Recorded.Records): every lane and environment a
//     deploying rule of release-rules.yaml names, the newest record of it;
//   - the workloads' images (Recorded.Workloads): an environment of
//     running-images.yaml whose lane no deploying rule covers (its records
//     are image builds that a pin and a GitOps sync deploy: research, the
//     plugins), the record of that lane that built the tag each workload
//     runs;
//   - a lane whose rules deploy nothing and that running-images.yaml lists
//     no workloads for is listed once, environment unknown, with the
//     reason: no record says what runs;
//   - the delivery runs of deliverables.yaml's rows whose pipeline no
//     deploying rule covers, or all of them when the records are not read.
// deliverables.yaml says what is released by itself; it is not widened to
// be read.

// Recorded is what the release records say each environment runs.
type Recorded struct {
	// Rules are release-rules.yaml's rules, in order.
	Rules []releases.Rule
	// Records lists every retained record, newest completion first.
	Records func(ctx context.Context) ([]releases.Record, error)
	// Workloads are the environments running-images.yaml lists deployments
	// for; nil reads none.
	Workloads func() ([]releases.WorkloadEnv, error)
	// Tag is the tag of the image a deployment runs.
	Tag func(ctx context.Context, namespace, name string) (string, error)
}

// RecordsOf is Recorded on the release records' handler: their rules, the
// records, the workloads running-images.yaml lists and the tags they run;
// nil when this process has no release records.
func RecordsOf(h *releases.Handler) *Recorded {
	if h == nil || h.Service() == nil {
		return nil
	}
	svc := h.Service()
	return &Recorded{Rules: svc.Status().RuleList, Records: svc.List, Workloads: svc.WorkloadEnvs, Tag: svc.DeploymentTag}
}

// workloadAt names a workload as namespace/name.
func workloadAt(w releases.Workload) string { return w.Namespace + "/" + w.Name }

// Sources are what ReachOf and RunningOf read.
type Sources struct {
	World World
	Table Table
	// Records is nil when the release records are not wired.
	Records *Recorded
}

// The sources an environment is read from, as Running.Source names them.
const (
	SourceRecords   = "release_records"
	SourceWorkloads = "workload_images"
	SourceRuns      = "delivery_runs"
)

// Placement is what one deliverable's environment runs of a repository,
// read for one commit of it.
type Placement struct {
	Deliverable, Environment, Pipeline string
	// Prod: the row is a PROD row (environment or pipeline names prod).
	Prod bool
	// Running is the repository's commit the newest successful delivery
	// shipped; Run is that delivery.
	Running, Run string
	// Has: Running has the commit in its history.
	Has bool
	// Brought is the earliest kept successful delivery that has the commit,
	// set only when the kept delivery before it is known not to have it: ""
	// when that is not known (the older runs are not kept, or the walk
	// stopped at its bound).
	Brought string
	// Underway is a delivery of exactly this commit that is running; Failed
	// the newest delivery of exactly this commit that failed.
	Underway, Failed string
	// Reason says what this environment runs was not read; "" when it was.
	Reason string
	// BroughtStarted and BroughtCompleted are when Brought ran, when the
	// release record of it says; zero otherwise.
	BroughtStarted, BroughtCompleted time.Time
	// Unplaced: which environment this is, is not known (a lane whose
	// records say nothing of what runs); it stands for STG and PROD both.
	Unplaced bool
}

// Reach is where one commit of one repository is: on main, and in what each
// deliverable's environment runs.
type Reach struct {
	// MainRead: whether main has the commit was read; OnMain is the answer.
	// MainReason says why it was not read.
	MainRead, OnMain bool
	MainReason       string
	Placements       []Placement
}

// broughtWalk bounds how many kept successful deliveries ReachOf walks back
// through to find the one that brought a commit: each step is one ancestry
// read of Gitea.
const broughtWalk = 12

// Within says whether ancestor is in commit's history in repo (git
// merge-base --is-ancestor).
type Within func(ctx context.Context, repo, ancestor, commit string) (bool, error)

// shipment is what one successful delivery put in an environment.
type shipment struct {
	run                string
	commits            map[string]string
	started, completed time.Time
}

// environment is one environment as read: where from, what runs, and the
// deliveries before.
type environment struct {
	deliverable, environment, pipeline, source string
	prod                                       bool
	// shipped is newest first; shipped[0] is what runs, and each before it
	// ran there in turn, so the one that brought a commit is read by walking
	// back. An environment read by its workloads' images has only what runs.
	shipped []shipment
	// holds are the repositories the environment holds a commit of; nil
	// when not known (reason says why).
	holds        map[string]bool
	reason, note string
	// param is the run parameter of a repository's commit (deliverables.yaml);
	// nil: a run is of the commit when any parameter is the commit.
	param func(repo string) string
	// runs are the pipeline's runs when they were read for the shipments.
	runs     []Run
	runsErr  error
	runsRead bool
}

// named says whether a run delivers exactly commit of repo.
func (e environment) named(r Run, repo, commit string) bool {
	if e.param != nil {
		p := e.param(repo)
		return p != "" && r.Params[p] == commit
	}
	for _, v := range r.Params {
		if v == commit {
			return true
		}
	}
	return false
}

func isProd(environment, pipeline string) bool {
	return strings.Contains(strings.ToLower(environment), "prod") || strings.Contains(strings.ToLower(pipeline), "prod")
}

// laneEnv is one lane and environment a deploying rule names, with the
// pipeline of the first such rule that names one.
type laneEnv struct{ lane, env, pipeline string }

func deployingLanes(rules []releases.Rule) []laneEnv {
	var out []laneEnv
	at := map[string]int{}
	for _, r := range rules {
		if !r.Deploys {
			continue
		}
		key := r.Lane + "/" + r.Env
		if i, ok := at[key]; ok {
			if out[i].pipeline == "" {
				out[i].pipeline = r.Match.Pipeline
			}
			continue
		}
		at[key] = len(out)
		out = append(out, laneEnv{r.Lane, r.Env, r.Match.Pipeline})
	}
	return out
}

// readEnvironments reads every environment, keeping those that may hold a
// commit of repo ("" keeps all). An environment whose holdings were not read
// is kept only when no environment that was read holds repo.
func readEnvironments(ctx context.Context, src Sources, repo string) []environment {
	var all []environment
	covered := map[string]bool{}
	if rec := src.Records; rec != nil && rec.Records != nil {
		records, err := rec.Records(ctx)
		if err == nil {
			for _, le := range deployingLanes(rec.Rules) {
				if le.pipeline != "" {
					covered[le.pipeline] = true
				}
			}
		}
		// Records not read: a row of deliverables.yaml answers for its
		// pipeline from its runs, and the record environment of that
		// pipeline is not listed beside it.
		rows := map[string]bool{}
		for _, d := range src.Table.Deliverables {
			rows[d.Pipeline] = err != nil
		}
		for _, e := range recordEnvironments(rec, records, err) {
			if !rows[e.pipeline] {
				all = append(all, e)
			}
		}
		byWorkloads, lanes := workloadEnvironments(ctx, rec, records, err, repo)
		all = append(all, byWorkloads...)
		all = append(all, undeployedLanes(rec, records, err, lanes)...)
	}
	for _, d := range src.Table.Deliverables {
		if !covered[d.Pipeline] {
			all = append(all, runEnvironment(ctx, src.World, d))
		}
	}
	var held, unknown []environment
	for _, e := range all {
		switch {
		case repo == "" || e.holds[repo]:
			held = append(held, e)
		case e.holds == nil:
			unknown = append(unknown, e)
		}
	}
	if repo != "" && len(held) == 0 {
		held = unknown
	}
	sort.SliceStable(held, func(i, j int) bool { return held[i].deliverable < held[j].deliverable })
	return held
}

// recordEnvironments are the lanes and environments the deploying rules
// name, each from its deploying records.
func recordEnvironments(rec *Recorded, records []releases.Record, err error) []environment {
	var out []environment
	for _, le := range deployingLanes(rec.Rules) {
		e := environment{deliverable: le.lane + "-" + le.env, environment: le.env, pipeline: le.pipeline,
			source: SourceRecords, prod: isProd(le.env, le.pipeline)}
		if err != nil {
			e.reason = "the release records were not read: " + err.Error()
			out = append(out, e)
			continue
		}
		for _, r := range records {
			if r.Deploys && r.Lane == le.lane && r.Env == le.env {
				e.shipped = append(e.shipped, shipmentOf(r))
			}
		}
		if len(e.shipped) == 0 {
			e.reason = "no deployment of " + le.lane + "/" + le.env + " is recorded"
		} else {
			e.holds = map[string]bool{}
			for name := range e.shipped[0].commits {
				e.holds[name] = true
			}
		}
		out = append(out, e)
	}
	return out
}

func shipmentOf(r releases.Record) shipment {
	s := shipment{run: r.Run, commits: map[string]string{}, started: r.StartedAt.UTC(), completed: r.CompletedAt.UTC()}
	for name, b := range r.Repos {
		if b.SHA != "" {
			s.commits[name] = b.SHA
		}
	}
	return s
}

// undeployedLanes are the lanes whose rules deploy nothing: their records
// are image builds that a pin and a GitOps sync deploy, so no record says
// what their environment runs. Each is one entry, its environment not
// known, holding the repositories of the lane's newest record. A lane in
// byWorkloads is read by its workloads' images instead and left out.
func undeployedLanes(rec *Recorded, records []releases.Record, err error, byWorkloads map[string]bool) []environment {
	deploys, seen := map[string]bool{}, map[string]bool{}
	var lanes []string
	for _, r := range rec.Rules {
		deploys[r.Lane] = deploys[r.Lane] || r.Deploys
		if !seen[r.Lane] {
			seen[r.Lane] = true
			lanes = append(lanes, r.Lane)
		}
	}
	var out []environment
	for _, lane := range lanes {
		if deploys[lane] || byWorkloads[lane] {
			continue
		}
		e := environment{deliverable: lane, source: SourceRecords,
			reason: "the release records of lane " + lane + " are image builds that a pin and a GitOps sync deploy: what its environment runs is not read"}
		if err != nil {
			e.reason = "the release records were not read: " + err.Error()
			out = append(out, e)
			continue
		}
		for _, r := range records {
			if r.Lane == lane {
				e.holds = map[string]bool{}
				for name := range r.Repos {
					e.holds[name] = true
				}
				break
			}
		}
		if e.holds == nil {
			e.holds = map[string]bool{}
		}
		out = append(out, e)
	}
	return out
}

// workloadEnvironments are the environments running-images.yaml lists
// deployments for whose lane and environment no deploying rule covers: what
// runs is what the record that built each workload's image (same lane, same
// tag) shipped. Their records are builds, not deployments: when a commit got
// there is not read. lanes are the lanes so read, listed for repo or not;
// running-images.yaml not read leaves both empty.
func workloadEnvironments(ctx context.Context, rec *Recorded, records []releases.Record, recErr error, repo string) (out []environment, lanes map[string]bool) {
	lanes = map[string]bool{}
	if rec.Workloads == nil {
		return nil, lanes
	}
	envs, err := rec.Workloads()
	if err != nil {
		return nil, lanes
	}
	deploying := map[string]bool{}
	for _, le := range deployingLanes(rec.Rules) {
		deploying[le.lane+"/"+le.env] = true
	}
	laneRepos := map[string]map[string]bool{}
	for _, r := range records {
		if laneRepos[r.Lane] == nil {
			laneRepos[r.Lane] = map[string]bool{}
		}
		for name := range r.Repos {
			laneRepos[r.Lane][name] = true
		}
	}
	for _, we := range envs {
		if deploying[we.Lane+"/"+we.Env] {
			continue
		}
		lanes[we.Lane] = true
		e := environment{deliverable: we.Lane + "-" + we.Env, environment: we.Env, source: SourceWorkloads, prod: isProd(we.Env, "")}
		if recErr != nil {
			e.reason = "the release records were not read: " + recErr.Error()
			out = append(out, e)
			continue
		}
		// A repository none of the lane's records holds is not read for:
		// the workloads are not read from the cluster for it.
		if repo != "" && !laneRepos[we.Lane][repo] {
			continue
		}
		readWorkloads(ctx, rec, records, we, &e)
		out = append(out, e)
	}
	return out, lanes
}

// readWorkloads fills e from the tag each workload of we runs.
func readWorkloads(ctx context.Context, rec *Recorded, records []releases.Record, we releases.WorkloadEnv, e *environment) {
	commits := map[string]string{}
	var first *releases.Record
	var unmatched, conflicts []string
	for _, w := range we.Workloads {
		at := workloadAt(w)
		if rec.Tag == nil {
			unmatched = append(unmatched, at+" (no reader of deployments)")
			continue
		}
		tag, err := rec.Tag(ctx, w.Namespace, w.Name)
		if err != nil {
			unmatched = append(unmatched, at+" (not read: "+err.Error()+")")
			continue
		}
		var built *releases.Record
		for i := range records {
			if records[i].Lane == we.Lane && tag != "" && records[i].Tag == tag {
				built = &records[i]
				break
			}
		}
		if built == nil {
			unmatched = append(unmatched, at+" runs "+tag+", which no record of lane "+we.Lane+" built")
			continue
		}
		if first == nil {
			first = built
		}
		for name, b := range built.Repos {
			if b.SHA == "" {
				continue
			}
			if prev, ok := commits[name]; ok && prev != b.SHA {
				conflicts = append(conflicts, name+" "+short(prev)+" and "+short(b.SHA))
				continue
			}
			commits[name] = b.SHA
		}
	}
	switch {
	case len(conflicts) > 0:
		e.reason = "its workloads run builds of different commits: " + strings.Join(conflicts, "; ")
	case first == nil:
		e.reason = "no workload runs an image a record of lane " + we.Lane + " built: " + strings.Join(unmatched, "; ")
	default:
		e.pipeline = first.Pipeline
		e.shipped = []shipment{{run: first.Run, commits: commits}}
		e.holds = map[string]bool{}
		for name := range commits {
			e.holds[name] = true
		}
		if len(unmatched) > 0 {
			e.note = "not read: " + strings.Join(unmatched, "; ")
		}
	}
}

// runEnvironment is one row of deliverables.yaml, from its pipeline's runs:
// the successful ones, newest first, by the parameters its commits name.
func runEnvironment(ctx context.Context, w World, d Deliverable) environment {
	e := environment{deliverable: d.Name, environment: d.Environment, pipeline: d.Pipeline, source: SourceRuns,
		prod: d.prod(), holds: map[string]bool{}, param: func(repo string) string { return paramOf(d, repo) }}
	for _, c := range d.Commits {
		e.holds[c.Repo] = true
	}
	runs, err := w.Runs(ctx, d.Pipeline)
	e.runs, e.runsErr, e.runsRead = runs, err, true
	if err != nil {
		e.reason = fmt.Sprintf("the runs of %s were not read: %v", d.Pipeline, err)
		return e
	}
	for _, r := range runs {
		if r.Status != RunSucceeded {
			continue
		}
		s := shipment{run: r.Name, commits: map[string]string{}, completed: r.Completed.UTC()}
		for _, c := range d.Commits {
			if v := r.Params[c.Param]; v != "" {
				s.commits[c.Repo] = v
			}
		}
		e.shipped = append(e.shipped, s)
	}
	if len(e.shipped) == 0 {
		e.reason = "no successful delivery of " + d.Pipeline + " is kept"
	}
	return e
}

// ReachOf reads whether main and each environment holding repo have commit.
// A read that fails leaves its part unread with the reason; nothing is
// inferred from the parts around it.
func ReachOf(ctx context.Context, src Sources, repo, commit string, within Within) Reach {
	type pair struct{ ancestor, commit string }
	known := map[pair]bool{}
	has := func(ctx context.Context, of string) (bool, error) {
		p := pair{commit, of}
		if v, ok := known[p]; ok {
			return v, nil
		}
		v, err := within(ctx, repo, commit, of)
		if err == nil {
			known[p] = v
		}
		return v, err
	}
	var out Reach
	if head, err := src.World.Head(ctx, repo); err != nil || head == "" {
		out.MainReason = fmt.Sprintf("main of %s was not read: %v", repo, err)
		if err == nil {
			out.MainReason = "main of " + repo + " was not read: no head"
		}
	} else if on, err := has(ctx, head); err != nil {
		out.MainReason = "whether main has this commit was not read: " + err.Error()
	} else {
		out.MainRead, out.OnMain = true, on
	}
	for _, e := range readEnvironments(ctx, src, repo) {
		p := Placement{Deliverable: e.deliverable, Environment: e.environment, Pipeline: e.pipeline, Prod: e.prod, Reason: e.reason, Unplaced: e.environment == ""}
		// A delivery of exactly this commit running, or failed. The runs of a
		// record's pipeline are read here; failing that read leaves both "".
		if !e.runsRead && e.pipeline != "" && e.reason == "" {
			e.runs, e.runsErr = src.World.Runs(ctx, e.pipeline)
		}
		if e.runsErr == nil {
			for _, r := range e.runs {
				switch {
				case r.Status == RunSucceeded || !e.named(r, repo, commit):
				case r.Status == RunRunning && p.Underway == "":
					p.Underway = r.Name
				case r.Status == RunFailed && p.Failed == "":
					p.Failed = r.Name
				}
			}
		}
		// Walk back from what runs while each delivery has the commit: the
		// last that has it, before one that does not, brought it.
		for i, s := range e.shipped {
			of := s.commits[repo]
			if of == "" {
				if i == 0 {
					p.Reason = "what " + s.run + " shipped names no commit of " + repo
				}
				break
			}
			in, err := has(ctx, of)
			if err != nil {
				if i == 0 {
					p.Reason = "whether " + s.run + " has this commit was not read: " + err.Error()
				}
				break
			}
			if i == 0 {
				p.Running, p.Run, p.Has = of, s.run, in
			}
			if !in {
				if i > 0 {
					b := e.shipped[i-1]
					p.Brought, p.BroughtStarted, p.BroughtCompleted = b.run, b.started, b.completed
				}
				break
			}
			if i+1 == broughtWalk {
				break
			}
		}
		out.Placements = append(out.Placements, p)
	}
	return out
}

// CommitReach is ReachOf on one pass's world, the table that ships and the
// release records, as the delivery read takes it: nil world (no delivery
// service or ledger) or a table that does not load leaves all of it unread
// with the reason.
func CommitReach(ctx context.Context, w *Live, rec *Recorded, repo, commit string, within Within) deliveryview.CommitReach {
	if w == nil {
		return deliveryview.CommitReach{Reason: "the delivery service or the evidence ledger is not connected"}
	}
	table, _, err := LoadTable()
	if err != nil {
		return deliveryview.CommitReach{Reason: "the deliverables table does not load: " + err.Error()}
	}
	r := ReachOf(ctx, Sources{World: w, Table: table, Records: rec}, repo, commit, within)
	out := deliveryview.CommitReach{Main: deliveryview.MainReach{Read: r.MainRead, On: r.OnMain, Reason: r.MainReason}}
	for _, p := range r.Placements {
		out.Placements = append(out.Placements, deliveryview.Placement(p))
	}
	return out
}

// paramOf is the pipeline parameter that takes repo's commit in d; "" when d
// holds no commit of repo.
func paramOf(d Deliverable, repo string) string {
	for _, c := range d.Commits {
		if c.Repo == repo {
			return c.Param
		}
	}
	return ""
}

// Running is what one environment runs: the commits the delivery that put
// them there shipped, by repository.
type Running struct {
	Deliverable string `json:"deliverable"`
	Environment string `json:"environment"`
	Pipeline    string `json:"pipeline"`
	// Source is where it was read from: release_records, workload_images
	// or delivery_runs.
	Source string `json:"source"`
	// Run is the delivery that put the commits there (for workload_images,
	// the build of the image the workloads run); Since when it ended
	// (omitted when that is not known, and for workload_images, whose build
	// is not when it began to run).
	Run     string            `json:"run,omitempty"`
	Commits map[string]string `json:"commits,omitempty"`
	Since   time.Time         `json:"since,omitzero"`
	// ReadAt is when it was read.
	ReadAt time.Time `json:"read_at"`
	// Reason says why what it runs is not known; "" when it is.
	Reason string `json:"reason,omitempty"`
	// Note names what of it was not read when the rest was.
	Note string `json:"note,omitempty"`
}

// RunningOf reads what every environment runs; repo, when not empty, keeps
// the environments that hold a commit of it.
func RunningOf(ctx context.Context, src Sources, repo string, now func() time.Time) []Running {
	out := []Running{}
	for _, e := range readEnvironments(ctx, src, repo) {
		row := Running{Deliverable: e.deliverable, Environment: e.environment, Pipeline: e.pipeline, Source: e.source,
			ReadAt: now().UTC().Truncate(time.Second), Reason: e.reason, Note: e.note}
		if e.reason == "" && len(e.shipped) > 0 {
			s := e.shipped[0]
			row.Run, row.Commits, row.Since = s.run, s.commits, s.completed
		}
		out = append(out, row)
	}
	return out
}
