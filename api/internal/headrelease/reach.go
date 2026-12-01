package headrelease

import (
	"context"
	"fmt"
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// What each environment runs, read for the delivery page: per deliverable of
// the table, the commits its newest successful delivery shipped (RunningOf);
// and for one commit of one repository, whether main and each environment
// have it (ReachOf). Both read the world each time and keep nothing.

// Placement is what one deliverable's environment runs of a repository, read
// for one commit of it.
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

// ReachOf reads whether main and each deliverable holding repo have commit.
// A read that fails leaves its part unread with the reason; nothing is
// inferred from the parts around it.
func ReachOf(ctx context.Context, w World, t Table, repo, commit string, within Within) Reach {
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
	if head, err := w.Head(ctx, repo); err != nil || head == "" {
		out.MainReason = fmt.Sprintf("main of %s was not read: %v", repo, err)
		if err == nil {
			out.MainReason = "main of " + repo + " was not read: no head"
		}
	} else if on, err := has(ctx, head); err != nil {
		out.MainReason = "whether main has this commit was not read: " + err.Error()
	} else {
		out.MainRead, out.OnMain = true, on
	}
	for _, d := range t.Deliverables {
		param := paramOf(d, repo)
		if param == "" {
			continue
		}
		p := Placement{Deliverable: d.Name, Environment: d.Environment, Pipeline: d.Pipeline, Prod: d.prod()}
		runs, err := w.Runs(ctx, d.Pipeline)
		if err != nil {
			p.Reason = fmt.Sprintf("the runs of %s were not read: %v", d.Pipeline, err)
			out.Placements = append(out.Placements, p)
			continue
		}
		var succeeded []Run
		for _, r := range runs {
			switch {
			case r.Status == RunSucceeded:
				succeeded = append(succeeded, r)
			case r.Params[param] != commit:
			case r.Status == RunRunning && p.Underway == "":
				p.Underway = r.Name
			case r.Status == RunFailed && p.Failed == "":
				p.Failed = r.Name
			}
		}
		if len(succeeded) == 0 {
			p.Reason = "no successful delivery of " + d.Pipeline + " is kept"
		}
		// Walk back from the newest successful delivery while each has the
		// commit: the last that has it, before one that does not, brought it.
		for i, r := range succeeded {
			of := r.Params[param]
			if of == "" {
				if i == 0 {
					p.Reason = "the newest successful delivery of " + d.Pipeline + " names no " + param
				}
				break
			}
			in, err := has(ctx, of)
			if err != nil {
				if i == 0 {
					p.Reason = "whether " + r.Name + " has this commit was not read: " + err.Error()
				}
				break
			}
			if i == 0 {
				p.Running, p.Run, p.Has = of, r.Name, in
			}
			if !in {
				if i > 0 {
					p.Brought = succeeded[i-1].Name
				}
				break
			}
			if i+1 == broughtWalk {
				break
			}
		}
		out.Placements = append(out.Placements, p)
	}
	sort.SliceStable(out.Placements, func(i, j int) bool { return out.Placements[i].Deliverable < out.Placements[j].Deliverable })
	return out
}

// CommitReach is ReachOf on one pass's world and the table that ships, as
// the delivery read takes it: nil world (no delivery service or ledger) or a
// table that does not load leaves all of it unread with the reason.
func CommitReach(ctx context.Context, w *Live, repo, commit string, within Within) deliveryview.CommitReach {
	if w == nil {
		return deliveryview.CommitReach{Reason: "the delivery service or the evidence ledger is not connected"}
	}
	table, _, err := LoadTable()
	if err != nil {
		return deliveryview.CommitReach{Reason: "the deliverables table does not load: " + err.Error()}
	}
	r := ReachOf(ctx, w, table, repo, commit, within)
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

// Running is what one deliverable's environment runs: the commits its newest
// successful delivery shipped, by repository.
type Running struct {
	Deliverable string `json:"deliverable"`
	Environment string `json:"environment"`
	Pipeline    string `json:"pipeline"`
	// Run is the delivery that put the commits there; Since when it ended
	// (omitted when the cluster does not say).
	Run     string            `json:"run,omitempty"`
	Commits map[string]string `json:"commits,omitempty"`
	Since   time.Time         `json:"since,omitzero"`
	// ReadAt is when the runs were read.
	ReadAt time.Time `json:"read_at"`
	// Reason says why what it runs is not known; "" when it is.
	Reason string `json:"reason,omitempty"`
}

// RunningOf reads what every deliverable's environment runs; repo, when not
// empty, keeps the deliverables that hold a commit of it.
func RunningOf(ctx context.Context, w World, t Table, repo string, now func() time.Time) []Running {
	out := []Running{}
	for _, d := range t.Deliverables {
		if repo != "" && paramOf(d, repo) == "" {
			continue
		}
		row := Running{Deliverable: d.Name, Environment: d.Environment, Pipeline: d.Pipeline}
		runs, err := w.Runs(ctx, d.Pipeline)
		row.ReadAt = now().UTC().Truncate(time.Second)
		if err != nil {
			row.Reason = fmt.Sprintf("the runs of %s were not read: %v", d.Pipeline, err)
			out = append(out, row)
			continue
		}
		row.Reason = "no successful delivery of " + d.Pipeline + " is kept"
		for _, r := range runs {
			if r.Status != RunSucceeded {
				continue
			}
			row.Run, row.Since, row.Reason, row.Commits = r.Name, r.Completed.UTC(), "", map[string]string{}
			for _, c := range d.Commits {
				if v := r.Params[c.Param]; v != "" {
					row.Commits[c.Repo] = v
				}
			}
			break
		}
		out = append(out, row)
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].Deliverable < out[j].Deliverable })
	return out
}
