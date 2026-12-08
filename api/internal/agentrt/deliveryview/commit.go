package deliveryview

import (
	"strings"
	"time"
)

// Commit delivery: the eight stages of any commit of a named repository that
// no work named. They come from what the platform reads of it, each from its
// own source:
//
//   - handed_in, landing_ci: the recorded pipeline runs of the commit
//     (pipeline_seen): its CI runs, and the bifrost-land runs whose revision
//     it is or that landed it;
//   - on_main: whether main's history has it (Gitea), and when a recorded
//     landing put it there;
//   - full_ci: its recorded CI runs that the PROD release counts (fullCI);
//   - stg, prod_release, on_prod: what each environment runs (the release
//     records, the workloads' images, or the delivery runs of
//     deliverables.yaml: headrelease.ReachOf), with the times of the
//     delivery that brought it as its recorded run or its release record
//     has them.
//
// owner_wait is not recorded for any commit. A read that failed leaves its
// stages unknown with the reason, never inferred from the stages around them.

// LandPipeline is the pipeline that lands a ready/ commit on main.
const LandPipeline = "bifrost-land"

// MainReach is whether main has the commit: Read false means it was not read,
// and Reason says why.
type MainReach struct {
	Read, On bool
	Reason   string
}

// Placement is what one deliverable's environment runs of the repository,
// read for the commit (headrelease.Placement).
type Placement struct {
	Deliverable, Environment, Pipeline string
	Prod                               bool
	Running, Run                       string
	Has                                bool
	Brought, Underway, Failed, Reason  string
	// BroughtStarted and BroughtCompleted are when Brought ran, when its
	// release record says; zero otherwise.
	BroughtStarted, BroughtCompleted time.Time
	// Unplaced: which environment this is, is not known (a lane whose
	// records say nothing of what runs); it stands for STG and PROD both.
	Unplaced bool
}

// CommitReach is where the commit is beyond the recorded runs. Reason, when
// set, says none of it was read.
type CommitReach struct {
	Main       MainReach
	Placements []Placement
	Reason     string
}

// CommitDelivery is everything FoldCommitDelivery reads.
type CommitDelivery struct {
	Repo, Commit string
	// Runs are the recorded runs of the commit (its revision or landed
	// commit) and of the deliveries that brought it: nil when they were not
	// read.
	Runs  []Run
	Reach CommitReach
}

// landRuns is what the recorded bifrost-land runs of one commit say.
type landRuns struct {
	started time.Time
	// landed is when a run first put exactly this commit on main.
	landed time.Time
	// elsewhere is the commit a run landed this one as, by run.
	elsewhere, elsewhereRun string
	// last is the newest completed run whose revision is the commit.
	last Run
}

func (l *landRuns) add(r Run, commit string) {
	if !r.StartedAt.IsZero() && (l.started.IsZero() || r.StartedAt.Before(l.started)) {
		l.started = r.StartedAt
	}
	landed := strings.HasPrefix(r.Outcome, "landed")
	switch {
	case landed && r.LandedCommit == commit:
		if !r.CompletedAt.IsZero() && (l.landed.IsZero() || r.CompletedAt.Before(l.landed)) {
			l.landed = r.CompletedAt
		}
	case landed && r.Revision == commit && r.LandedCommit != "":
		l.elsewhere, l.elsewhereRun = r.LandedCommit, r.Run
	}
	if r.Revision == commit && (l.last.Run == "" || r.CompletedAt.After(l.last.CompletedAt)) {
		l.last = r
	}
}

// refusal says why the newest landing of the commit did not land it; "" when
// it was not refused or failed.
func (l *landRuns) refusal() string {
	r := l.last
	switch {
	case r.Run == "" || strings.HasPrefix(r.Outcome, "landed"):
		return ""
	case r.Outcome == "refused":
		if r.RefusalID != "" {
			return "landing refused (" + r.RefusalID + "): " + r.Run
		}
		return "landing refused: " + r.Run
	case r.Result == "Failed":
		return "landing failed: " + r.Run
	}
	return ""
}

func earliest(a, b time.Time) time.Time {
	if a.IsZero() || (!b.IsZero() && b.Before(a)) {
		return b
	}
	return a
}

func shortCommit(c string) string {
	if len(c) > 12 {
		return c[:12]
	}
	return c
}

// FoldCommitDelivery gives the eight stages of in's commit, in order, and the
// warnings the answer carries. It is pure.
func FoldCommitDelivery(in CommitDelivery) ([]DeliveryStage, []string) {
	st := make([]DeliveryStage, len(DeliveryStageOrder))
	for i, name := range DeliveryStageOrder {
		st[i] = DeliveryStage{Stage: name}
	}
	reached := make([]bool, len(st))
	unknown := make([]string, len(st))
	warnings := []string{"no work named this commit: its stages are read from its recorded runs, main and what each environment runs"}

	byRun := map[string]Run{}
	var first time.Time
	var ci externalRuns
	var land landRuns
	for _, r := range in.Runs {
		byRun[r.Run] = r
		if r.Revision != in.Commit && r.LandedCommit != in.Commit {
			continue
		}
		first = earliest(first, r.CreatedAt)
		switch {
		case r.Pipeline == LandPipeline:
			land.add(r, in.Commit)
		case r.Kind == "ci" && r.Revision == in.Commit:
			ci.add(r)
		}
	}
	notRead := "the recorded pipeline runs were not read"

	// handed_in: the commit's first recorded run.
	h := &st[0]
	switch {
	case in.Runs == nil:
		unknown[0] = notRead
	case first.IsZero():
		unknown[0] = "no work named this commit and no run of it is recorded"
	default:
		h.EnteredAt, h.Source, reached[0] = first, "pipeline_seen", true
	}

	// landing_ci: its CI and its landing. Landed on main as itself ends the
	// stage; a refused newest landing holds it, however its CI went.
	c := &st[1]
	c.EnteredAt, c.WaitsOn, c.Source = earliest(ci.started, land.started), "CI", "pipeline_seen"
	switch refused := land.refusal(); {
	case in.Runs == nil:
		unknown[1] = notRead
	case !land.landed.IsZero():
		c.LeftAt, reached[1] = land.landed, true
	case refused != "":
		c.Reason, c.WaitsOn = refused, "landing"
	case !ci.green.IsZero():
		c.LeftAt, reached[1] = ci.green, true
	case ci.failed != "":
		c.Reason = "CI failed: " + ci.failed
	case c.EnteredAt.IsZero():
		unknown[1] = "no CI or landing run of this commit is recorded"
	}
	if land.elsewhere != "" && land.elsewhere != in.Commit {
		warnings = append(warnings, "landed on main as "+land.elsewhere+" by "+land.elsewhereRun+"; these stages are of this commit itself")
	}

	unknown[2] = "the merge into main happens in Gitea; the platform does not record who waited for it"

	// on_main: Gitea says whether main has it; a recorded landing says when.
	m, main := &st[3], in.Reach.Main
	switch {
	case in.Reach.Reason != "":
		unknown[3] = in.Reach.Reason
	case !main.Read:
		unknown[3] = main.Reason
		if unknown[3] == "" {
			unknown[3] = "whether main has this commit was not read"
		}
	case main.On:
		reached[3] = true
		if !land.landed.IsZero() {
			m.EnteredAt, m.Source = land.landed, "pipeline_seen"
		}
	}

	// full_ci: a ready/ commit landed as another is that commit's to run.
	if land.elsewhere != "" && land.elsewhere != in.Commit {
		unknown[4] = "landed on main as " + land.elsewhere + "; its full CI is that commit's"
	} else {
		full, why := fullCI(in.Runs, in.Commit)
		reached[4], unknown[4] = fullCIStage(&st[4], full), why
	}

	// stg, prod_release, on_prod: what each environment runs.
	env := func(prod bool) (Placement, bool, string) {
		name := "STG"
		if prod {
			name = "PROD"
		}
		if in.Reach.Reason != "" {
			return Placement{}, false, in.Reach.Reason
		}
		var mine []Placement
		for _, p := range in.Reach.Placements {
			if p.Prod == prod || p.Unplaced {
				mine = append(mine, p)
			}
		}
		if len(mine) == 0 {
			return Placement{}, false, "no environment the platform reads (release records, workload images, deliverables.yaml) delivers " + in.Repo + " to " + name
		}
		for _, p := range mine {
			if p.Has {
				return p, true, ""
			}
		}
		for _, p := range mine {
			if p.Reason != "" {
				return p, false, p.Deliverable + ": " + p.Reason
			}
		}
		return mine[0], false, ""
	}
	// brought is when the delivery that brought it ran: its recorded run,
	// else its release record.
	brought := func(p Placement) (Run, string, bool) {
		r, ok := byRun[p.Brought]
		if p.Brought != "" && ok && r.Result == "Succeeded" {
			return r, "pipeline_seen", true
		}
		if p.Brought != "" && !p.BroughtStarted.IsZero() && !p.BroughtCompleted.IsZero() {
			return Run{Run: p.Brought, StartedAt: p.BroughtStarted, CompletedAt: p.BroughtCompleted}, "release_record", true
		}
		why := "the delivery that brought it is not kept"
		if p.Brought != "" {
			why = "the run of the delivery that brought it (" + p.Brought + ") is not recorded"
		}
		warnings = append(warnings, p.Deliverable+" runs "+shortCommit(p.Running)+" ("+p.Run+"), which has this commit; when it got there is unknown: "+why)
		return Run{}, "", false
	}
	for _, prod := range []bool{false, true} {
		i, name := 5, "STG"
		if prod {
			i, name = 6, "PROD"
		}
		s := &st[i]
		s.WaitsOn = name + " release"
		p, has, why := env(prod)
		switch {
		case has:
			reached[i] = true
			if r, source, ok := brought(p); ok {
				s.EnteredAt, s.LeftAt, s.Source = r.StartedAt, r.CompletedAt, source
			}
		case why != "":
			unknown[i] = why
		case p.Underway != "":
			s.WaitsOn = name + " delivery " + p.Underway
		case p.Failed != "":
			s.Reason = name + " delivery failed: " + p.Failed
		}
	}
	q := &st[7]
	reached[7], unknown[7] = reached[6], unknown[6]
	if reached[7] && st[6].Source != "" {
		q.EnteredAt, q.Source = st[6].LeftAt, st[6].Source
	}

	// full_ci with no CI run of the commit recorded, while an environment
	// already runs it (a Trade commit whose runs are no longer kept): unknown,
	// not a stage the walk waits on.
	if !reached[4] && unknown[4] == "" && st[4].EnteredAt.IsZero() && st[4].Reason == "" && (reached[5] || reached[6]) {
		unknown[4] = "no full CI run of this commit is recorded"
	}

	// handed_in ends when the next stage with a time begins.
	for _, s := range st[1:] {
		if !s.EnteredAt.IsZero() && !s.EnteredAt.Before(h.EnteredAt) && reached[0] {
			h.LeftAt = s.EnteredAt
			break
		}
	}

	// States, as FoldExternalDelivery: a stage with its fact is done; the
	// first without one is current, the later ones not reached; a stage
	// whose source is missing is unknown and does not stop the walk.
	current := false
	for i := range st {
		x := &st[i]
		switch {
		case reached[i]:
			x.State, x.WaitsOn, x.Reason = StageDone, "", ""
		case unknown[i] != "":
			*x = DeliveryStage{Stage: x.Stage, State: StageUnknown, Reason: unknown[i]}
		case i == 4:
			// full_ci runs beside the STG delivery: it is current once its
			// CI passed and does not hold the stages after it.
			if !reached[1] {
				*x = DeliveryStage{Stage: x.Stage, State: StageNotReached}
			} else {
				x.State = StageCurrent
			}
		case current:
			*x = DeliveryStage{Stage: x.Stage, State: StageNotReached}
		default:
			x.State, current = StageCurrent, true
		}
	}
	return st, warnings
}
