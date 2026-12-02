package deliveryview

import (
	"encoding/json"
	"errors"
	"sort"
	"strings"
	"time"
)

// The ready queue: the ready/ branches of each repository that lands
// through the landing pipeline, and where each one is on its way to main.
// Each fact is read from its source: the branch and its head from Gitea; the
// finished CI and landing runs of the head from the evidence ledger
// (pipeline_seen, which records a run once it has ended); the runs under way
// from the cluster; whether main has the change from Gitea, by ancestry or
// by Change-Id, as the landing pipeline itself judges a branch it may
// remove. Nothing is inferred from a fact that was not read.

const (
	// LandingVar is the variable of the landing pipeline (LandPipeline)
	// that lists the repositories it lands.
	LandingVar = "LANDING_REPOS"
	// ReadyPrefix is the branch prefix a push to which asks for a landing.
	ReadyPrefix = "ready/"
)

// LandingRepo is a repository the landing pipeline lands, and the pipeline
// of its CI gate.
type LandingRepo struct {
	Name       string `json:"repo"`
	CIPipeline string `json:"ci_pipeline,omitempty"`
}

// LandingReposOf reads LANDING_REPOS out of the landing Pipeline object
// (any value named LANDING_REPOS in it: the land task's environment), sorted
// by name.
func LandingReposOf(pipeline map[string]any) ([]LandingRepo, error) {
	raw, ok := findNamedValue(pipeline, LandingVar)
	if !ok {
		return nil, errors.New("the landing pipeline has no " + LandingVar)
	}
	var doc map[string]struct {
		CI struct {
			Pipeline string `json:"pipeline"`
		} `json:"ci"`
	}
	if err := json.Unmarshal([]byte(raw), &doc); err != nil {
		return nil, errors.New(LandingVar + " is not JSON: " + err.Error())
	}
	out := make([]LandingRepo, 0, len(doc))
	for name, row := range doc {
		out = append(out, LandingRepo{Name: name, CIPipeline: row.CI.Pipeline})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Name < out[j].Name })
	return out, nil
}

// findNamedValue walks v for a map {name: <name>, value: <string>}.
func findNamedValue(v any, name string) (string, bool) {
	switch t := v.(type) {
	case map[string]any:
		if t["name"] == name {
			if s, ok := t["value"].(string); ok {
				return s, true
			}
		}
		keys := make([]string, 0, len(t))
		for k := range t {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if s, ok := findNamedValue(t[k], name); ok {
				return s, true
			}
		}
	case []any:
		for _, x := range t {
			if s, ok := findNamedValue(x, name); ok {
				return s, true
			}
		}
	}
	return "", false
}

// LiveRun is a pipeline run the cluster keeps now.
type LiveRun struct {
	Name     string
	Pipeline string
	Params   map[string]string
	Running  bool
	Created  time.Time
}

// The states of a ready/ branch, first that holds.
const (
	// ReadyOnMain: main has the branch's change (its head, or every commit
	// of it main lacks by Change-Id); the landing pipeline removes it.
	ReadyOnMain = "on_main"
	// ReadyLanding: a landing run of the branch is under way.
	ReadyLanding = "landing"
	// ReadyRefused: the newest finished landing of the head did not land
	// it.
	ReadyRefused = "refused"
	// ReadyCIRunning: a CI run of the head is under way.
	ReadyCIRunning = "ci_running"
	// ReadyCIRed: the newest finished CI run of the head failed.
	ReadyCIRed = "ci_red"
	// ReadyCIGreen: the newest finished CI run of the head succeeded, and
	// no landing of it is under way or recorded.
	ReadyCIGreen = "ci_green"
	// ReadyLanded: a recorded landing landed the head, and main was not
	// read to say whether it still has it.
	ReadyLanded = "landed"
	// ReadyNoRun: no run of the head is recorded or under way.
	ReadyNoRun = "no_run"
)

// ReadyBranch is one ready/ branch as the queue answers it.
type ReadyBranch struct {
	Branch      string    `json:"branch"`
	Head        string    `json:"head"`
	Title       string    `json:"title,omitempty"`
	ChangeID    string    `json:"change_id,omitempty"`
	CommittedAt time.Time `json:"committed_at,omitzero"`
	// PushedAt is when the first run of the head was created (a push to a
	// ready/ branch starts its CI and its landing); PushedAtSource says
	// where that was read: pipeline_seen or cluster.
	PushedAt       time.Time `json:"pushed_at,omitzero"`
	PushedAtSource string    `json:"pushed_at_source,omitempty"`
	State          string    `json:"state"`
	// Run is the run the state rests on.
	Run       string `json:"run,omitempty"`
	RefusalID string `json:"refusal_id,omitempty"`
	Refusal   string `json:"refusal,omitempty"`
	// OnMain and OnMainBy (ancestor, change_id) say whether main has the
	// change; MainRead false: that was not read, and Reason says why.
	OnMain   bool   `json:"on_main"`
	OnMainBy string `json:"on_main_by,omitempty"`
	MainRead bool   `json:"main_read"`
	// Ahead is how many commits the branch has that main lacks.
	Ahead  int    `json:"ahead"`
	Reason string `json:"reason,omitempty"`
}

// ReadyIn is everything FoldReadyBranch reads of one branch.
type ReadyIn struct {
	Branch GiteaBranch
	// Ahead are the commits the head has that main lacks, and MainSince the
	// commits main has that the head lacks; AheadRead false: they were not
	// read, MainReason says why. MainSince need not be read when Ahead is
	// empty.
	Ahead, MainSince []GiteaCommit
	AheadRead        bool
	MainReason       string
	// Runs are the recorded runs of the head (pipeline_seen); RunsRead
	// false: they were not read, RunsReason says why.
	Runs       []Run
	RunsRead   bool
	RunsReason string
	// Live are the runs of the repository's CI pipeline and of the landing
	// pipeline the cluster keeps now; LiveRead false: not read.
	Live       []LiveRun
	LiveRead   bool
	LiveReason string
	CIPipeline string
}

// OnMainOf says whether main has a branch's change: the branch has no
// commit main lacks (ancestor), or every commit it has that main lacks
// carries a Change-Id one of the commits main gained since has (change_id).
// A commit with no Change-Id is a change main does not have.
func OnMainOf(ahead, mainSince []GiteaCommit) (bool, string) {
	if len(ahead) == 0 {
		return true, "ancestor"
	}
	ids := map[string]bool{}
	for _, c := range mainSince {
		if id := ChangeID(c.Message); id != "" {
			ids[id] = true
		}
	}
	for _, c := range ahead {
		if id := ChangeID(c.Message); id == "" || !ids[id] {
			return false, ""
		}
	}
	return true, "change_id"
}

// namesCommit says whether a live run names commit under any parameter.
func namesCommit(r LiveRun, commit string) bool {
	for _, v := range r.Params {
		if v == commit {
			return true
		}
	}
	return false
}

// FoldReadyBranch gives one branch's place in the queue. It is pure.
func FoldReadyBranch(in ReadyIn) ReadyBranch {
	head := in.Branch.Head
	out := ReadyBranch{Branch: in.Branch.Name, Head: head.SHA, Title: head.Title(), ChangeID: ChangeID(head.Message),
		CommittedAt: head.Committed}
	var reasons []string
	if in.AheadRead {
		out.MainRead, out.Ahead = true, len(in.Ahead)
		out.OnMain, out.OnMainBy = OnMainOf(in.Ahead, in.MainSince)
	} else {
		reasons = append(reasons, "whether main has the change was not read: "+in.MainReason)
	}

	// The runs under way: a landing of this branch or head, a CI run of
	// the head.
	var landing, ciRunning string
	if in.LiveRead {
		for _, r := range in.Live {
			created := r.Created.UTC()
			if namesCommit(r, head.SHA) && !created.IsZero() && (out.PushedAt.IsZero() || created.Before(out.PushedAt)) {
				out.PushedAt, out.PushedAtSource = created, "cluster"
			}
			if !r.Running {
				continue
			}
			switch {
			case r.Pipeline == LandPipeline && landing == "" && (r.Params["branch"] == "refs/heads/"+in.Branch.Name || namesCommit(r, head.SHA)):
				landing = r.Name
			case r.Pipeline == in.CIPipeline && in.CIPipeline != "" && ciRunning == "" && namesCommit(r, head.SHA):
				ciRunning = r.Name
			}
		}
	} else {
		reasons = append(reasons, "the runs under way were not read: "+in.LiveReason)
	}

	// The finished runs of the head: its newest landing and its newest CI.
	var land, ci Run
	if in.RunsRead {
		for _, r := range in.Runs {
			if r.Revision != head.SHA {
				continue
			}
			if c := r.CreatedAt.UTC(); !c.IsZero() && (out.PushedAt.IsZero() || c.Before(out.PushedAt) || out.PushedAtSource == "cluster" && c.Equal(out.PushedAt)) {
				out.PushedAt, out.PushedAtSource = c, "pipeline_seen"
			}
			switch {
			case r.Pipeline == LandPipeline:
				if land.Run == "" || r.CompletedAt.After(land.CompletedAt) {
					land = r
				}
			case r.Kind == "ci":
				if ci.Run == "" || r.CompletedAt.After(ci.CompletedAt) {
					ci = r
				}
			}
		}
	} else {
		reasons = append(reasons, "the finished runs were not read: "+in.RunsReason)
	}
	landed := strings.HasPrefix(land.Outcome, "landed")
	refused := land.Run != "" && !landed && (land.Outcome == "refused" || land.Result == "Failed")

	switch {
	case out.OnMain:
		out.State = ReadyOnMain
	case landing != "":
		out.State, out.Run = ReadyLanding, landing
	case refused:
		out.State, out.Run, out.RefusalID, out.Refusal = ReadyRefused, land.Run, land.RefusalID, land.Refusal
	case ciRunning != "":
		out.State, out.Run = ReadyCIRunning, ciRunning
	case ci.Result == "Failed":
		out.State, out.Run = ReadyCIRed, ci.Run
	case ci.Result == "Succeeded" && !landed:
		out.State, out.Run = ReadyCIGreen, ci.Run
	case landed:
		out.State, out.Run = ReadyLanded, land.Run
	default:
		out.State = ReadyNoRun
	}
	out.Reason = strings.Join(reasons, "; ")
	return out
}
