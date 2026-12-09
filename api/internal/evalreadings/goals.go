package evalreadings

import (
	"context"
	"log/slog"
	"sync"
	"time"
)

// Target is a ledger standard bound to one of the readout's readings: its
// id, the reading's name and labels, the number to reach and which way is
// better (higher, else lower).
type Target struct {
	Standard string
	Name     string
	Labels   map[string]string
	Target   float64
	Better   string
}

// Targets reads the standards bound to the readout's readings as they stand
// now; the ledger's domain keeps them and the server lends the read.
type Targets func(ctx context.Context) ([]Target, error)

// Goal is the target a standard sets a reading, and whether the reading
// meets it: null when it has no value.
type Goal struct {
	Standard string  `json:"standard"`
	Target   float64 `json:"target"`
	Better   string  `json:"better"`
	Met      *bool   `json:"met"`
}

// targetsTTL is how long a process keeps the targets it read: a read folds
// the whole ledger.
const targetsTTL = time.Minute

// keptTargets is read kept for targetsTTL. A read that fails gives what was
// read last: a target is beside the numbers, and never fails a readout.
func keptTargets(read Targets, now func() time.Time) func(ctx context.Context) []Target {
	var mu sync.Mutex
	var kept []Target
	var at time.Time
	return func(ctx context.Context) []Target {
		if read == nil {
			return nil
		}
		mu.Lock()
		defer mu.Unlock()
		if !at.IsZero() && now().Sub(at) < targetsTTL {
			return kept
		}
		ts, err := read(ctx)
		if err != nil {
			slog.Warn("evalreadings: the standards' targets were not read", "err", err)
			return kept
		}
		kept, at = ts, now()
		return kept
	}
}

// withGoals sets each row's Goal from the standard bound to it, as the
// ledger's scorecard finds the row (pick): per window, the first whose labels
// hold the standard's, or with none given the first with no labels. A
// standard is judged over one day there, so a count's target other than 0 says
// nothing about a longer window and is left out of it; so is a target two
// standards set differently. list is the caller's own.
func withGoals(list []Reading, targets []Target) []Reading {
	conflict := map[int]bool{}
	for _, t := range targets {
		done := map[Window]bool{}
		for i := range list {
			r := &list[i]
			if r.Name != t.Name || done[r.Window] || len(t.Labels) == 0 && len(r.Labels) > 0 || !hasLabels(r.Labels, t.Labels) {
				continue
			}
			done[r.Window] = true
			if t.Target != 0 && r.Window.Days != 1 && (r.Unit == "count" || r.Unit == "minutes") {
				continue
			}
			g := &Goal{Standard: t.Standard, Target: t.Target, Better: "lower"}
			if t.Better == "higher" {
				g.Better = "higher"
			}
			if r.Value != nil {
				met := *r.Value <= g.Target
				if g.Better == "higher" {
					met = *r.Value >= g.Target
				}
				g.Met = &met
			}
			if r.Goal != nil && (r.Goal.Target != g.Target || r.Goal.Better != g.Better) {
				conflict[i] = true
			}
			if r.Goal == nil {
				r.Goal = g
			}
		}
	}
	for i := range conflict {
		list[i].Goal = nil
	}
	return list
}
