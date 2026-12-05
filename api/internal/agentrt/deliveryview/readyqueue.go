package deliveryview

import (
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
// remove, or by content when the change landed under another Change-Id.
// Nothing is inferred from a fact that was not read.

const (
	// LandingVar is the variable of the landing pipeline (LandPipeline)
	// that lists the repositories it lands.
	LandingVar = "LANDING_REPOS"
	// ReadyPrefix is the branch prefix a push to which asks for a landing.
	ReadyPrefix = "ready/"
)

// LandingRepo is a repository the landing pipeline lands, and the pipeline
// of its CI gate. The table is read by deliveryapi.LandingTableReader.
type LandingRepo struct {
	Name       string `json:"repo"`
	CIPipeline string `json:"ci_pipeline,omitempty"`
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
	// ReadyOnMain: main has the branch's change (its head, every commit of
	// it main lacks by Change-Id, or, file for file, its content:
	// ContentOnMain).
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
	// OnMain and OnMainBy say whether main has the change: ancestor (the
	// head is in main), change_id (main has every commit of it by
	// Change-Id), content (main's head holds what the head holds in every
	// path the branch changes: ContentOnMain); MainRead false: that was not
	// read, and Reason says why.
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
	// ContentOnMain: main's head holds, file for file, what the head holds
	// in every path the commits of Ahead change (ContentOnMain); read only
	// when OnMainOf says no and main gained commits since. false: no, or not
	// judged.
	ContentOnMain bool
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

// ContentMaxFiles is the most paths a branch's change may touch for
// ContentOnMain to judge it.
const ContentMaxFiles = 50

// ContentOnMain says whether main's head holds a branch's change by
// content: every path the branch's commits main lacks change has, at main's
// head, the object it has at the branch's head (same blob id), or is absent
// at both (a file the branch deletes). atHead and atMain are the object id
// of each path at each head, a path absent from the map absent at that
// head; the caller read every directory the paths are in at both heads.
// judged false: no paths, or more than ContentMaxFiles. A change main has
// under another Change-Id (the author committed the same patch again) is
// on main so; 2026-12-05, infra ready/engine-stg-2bbbcba.
func ContentOnMain(paths []string, atHead, atMain map[string]string) (on, judged bool) {
	if len(paths) == 0 || len(paths) > ContentMaxFiles {
		return false, false
	}
	for _, p := range paths {
		if atHead[p] != atMain[p] {
			return false, true
		}
	}
	return true, true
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
		if !out.OnMain && in.ContentOnMain {
			out.OnMain, out.OnMainBy = true, "content"
		}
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
