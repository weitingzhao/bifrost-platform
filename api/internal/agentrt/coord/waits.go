package coord

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A thread that pushed a ready/ branch waits for its CI run and its landing;
// one that holds the release window waits for its release run. Neither has
// stopped: 2026-12-05 12:03 CT the stall watch wrote seat.task.stalled
// (m_01M93JK7M7) for a taker waiting on ci-full. Waits reads both from the
// ledger: the release window's newest change and the bus's CI and landing
// runs started and not finished, matched to the threads' commits.

// SessionCommit is one commit a session made (lineage), on main or on the
// branch it was found on.
type SessionCommit struct {
	Session, SHA string
}

// SessionCommits is the commits sessions made lately; read is false when they
// could not be read: no thread then reads as waiting on CI.
type SessionCommits func(ctx context.Context) (commits []SessionCommit, read bool)

// waitRuns is how far back a run still going is looked for: a CI run or a
// landing takes minutes, and one started longer ago with no finish is a run
// the bus lost.
const waitRuns = 3 * time.Hour

// The bus's CI run events (bus/registry rocket.yaml), on streams ci:<run>.
const (
	ciRunStarted  = "ci.run.started"
	ciRunFinished = "ci.run.finished"
	windowType    = "release.window.changed"
)

// Waits is, by thread, what it waits on: SideWaitingCI or SideWaitingWindow.
type Waits map[string]string

// readWaits reads from the ledger the release window's holder and the CI and
// landing runs started within waitRuns and not finished, and the threads
// whose commits those runs test or land.
func readWaits(ctx context.Context, tx pgx.Tx, commits SessionCommits, now time.Time) (Waits, error) {
	w := Waits{}
	started, err := eventlog.OfType(ctx, tx, ciRunStarted, now.Add(-waitRuns), now.Add(time.Minute))
	if err != nil {
		return nil, err
	}
	if len(started) > 0 && commits != nil {
		finished, err := eventlog.OfType(ctx, tx, ciRunFinished, now.Add(-waitRuns), now.Add(time.Minute))
		if err != nil {
			return nil, err
		}
		if cs, ok := commits(ctx); ok {
			for th := range ciWaits(started, finished, cs) {
				w[th] = SideWaitingCI
			}
		}
	}
	win, err := eventlog.OfType(ctx, tx, windowType, now.Add(-24*time.Hour), now.Add(time.Minute))
	if err != nil {
		return nil, err
	}
	if th := windowHolder(win); th != "" {
		w[th] = SideWaitingWindow
	}
	return w, nil
}

// ciWaits is the threads with a commit that a CI run or a landing started and
// not finished tests: the run's commit is a commit of theirs (a ready/
// branch's head before its rebase, as the session pushed it).
func ciWaits(started, finished []eventlog.Row, cs []SessionCommit) map[string]bool {
	done := map[string]bool{}
	for _, r := range finished {
		done[r.Stream] = true
	}
	going := map[string]bool{}
	for _, r := range started {
		if c, _ := r.Body["commit"].(string); c != "" && !done[r.Stream] {
			going[c] = true
		}
	}
	out := map[string]bool{}
	for _, c := range cs {
		if c.Session != "" && c.SHA != "" && going[c.SHA] {
			out[threadName(c.Session)] = true
		}
	}
	return out
}

// windowHolder is the thread holding the release window by its changes in
// order: the last held, unless released or expired since; a queued change
// names one waiting in line, not the holder.
func windowHolder(rows []eventlog.Row) string {
	holder := ""
	for _, r := range rows {
		who, _ := r.Body["who"].(string)
		switch change, _ := r.Body["change"].(string); change {
		case "held":
			holder = who
		case "released", "expired":
			holder = ""
		}
	}
	if holder == "" {
		return ""
	}
	return threadName(holder)
}

// of is w by the threads that sit the waiting threads' seats now.
func (w Waits) of(succ Successors) Waits {
	out := Waits{}
	for th, why := range w {
		out[succ.Of(th)] = why
	}
	return out
}

// WithWaits gives a side that waits on CI or the release window that reason
// in place of quiet_on_task or queue_empty, and takes it out of idleness: a
// team whose only quiet sides wait so is not idle.
func WithWaits(teams []Team, w Waits, succ Successors) {
	if len(w) == 0 {
		return
	}
	waits := w.of(succ)
	for i := range teams {
		changed := false
		for j := range teams[i].Sides {
			s := &teams[i].Sides[j]
			why, ok := waits[s.Thread]
			if !ok || (s.Reason != SideQuietOnTask && s.Reason != SideQueueEmpty) {
				continue
			}
			s.Reason, s.Idle, changed = why, false, true
		}
		if changed && teams[i].Idle {
			teams[i].Idle, teams[i].IdleSince, teams[i].QuietMinutes = false, nil, 0
		}
	}
}
