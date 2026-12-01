package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// PlanDefinitionVersion is the version of the plan_* readings; the
// definition is shared notes domains/2-lineage/audit/
// spec-line-scorecard-readings-2026-12-01.md.
const PlanDefinitionVersion = "1"

// planStuckAfter: an active step whose last state change is older than this
// at the window's end is stuck.
const planStuckAfter = 7 * 24 * time.Hour

// planEtaFloor: below this many steps done in the 7 days before the window's
// end, the pace is too thin to give an ETA.
const planEtaFloor = 3

// planStep is a step of the plan tree: when it was created, and its state
// changes in order. A step starts planned.
type planStep struct {
	ID      string
	Created time.Time
	Changes []planChange
}

type planChange struct {
	To string
	At time.Time
}

// readPlan reads the steps created before to and their state changes before
// to. The node table holds what never changes (kind, created_at); the state
// at a time is replayed from plan_node_state_changed (eventlog.
// PlanStateChanges), so a past window reads the same on any day.
func readPlan(ctx context.Context, tx pgx.Tx, to time.Time) ([]planStep, error) {
	rows, err := tx.Query(ctx, `SELECT plan_node_id, created_at FROM agentrt.plan_node
	  WHERE node_kind = 'step' AND created_at < $1 ORDER BY plan_node_id`, to)
	if err != nil {
		return nil, err
	}
	var steps []planStep
	idx := map[string]int{}
	for rows.Next() {
		var s planStep
		if err := rows.Scan(&s.ID, &s.Created); err != nil {
			rows.Close()
			return nil, err
		}
		idx[s.ID] = len(steps)
		steps = append(steps, s)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, err
	}
	changes, err := eventlog.PlanStateChanges(ctx, tx, to)
	if err != nil {
		return nil, err
	}
	for _, c := range changes {
		if i, ok := idx[c.Node]; ok {
			steps[i].Changes = append(steps[i].Changes, planChange{To: c.To, At: c.At})
		}
	}
	return steps, nil
}

// planRound is the round a node belongs to: its id up to the first colon
// (R6:6.9-8 is in R6).
func planRound(id string) string {
	if r, _, ok := strings.Cut(id, ":"); ok {
		return r
	}
	return id
}

// stateAt is a step's state at t and when it last changed (its creation
// when it never did).
func (s planStep) stateAt(t time.Time) (string, time.Time) {
	state, since := "planned", s.Created
	for _, c := range s.Changes {
		if !c.At.Before(t) {
			break
		}
		state, since = c.To, c.At
	}
	return state, since
}

func planDef(rule string) Definition {
	d := def("agentrt.plan_node (step, created_at) and event ledger plan_node_state_changed (replayed; a step starts planned); round = node id before ':'", rule)
	d.Version, d.Code = PlanDefinitionVersion, "api/internal/evalreadings/plan.go"
	return d
}

// planReadings: plan_nodes_done, plan_steps, plan_step_stuck_days,
// plan_round_progress, plan_round_eta_days, by round. The plan tree carries
// no line per step, so none of these is by domain.
func (s ledgerSource) planReadings(w Window) ([]Reading, error) {
	names := []string{"plan_nodes_done", "plan_steps", "plan_step_stuck_days", "plan_round_progress", "plan_round_eta_days"}
	if s.plan == nil {
		out := make([]Reading, 0, len(names))
		for _, n := range names {
			out = append(out, finish(Reading{Name: n, Window: w, Definition: planDef(""), Note: "the plan tree is not readable on this platform"}, false))
		}
		return out, nil
	}
	steps, err := s.plan(w.To)
	if err != nil {
		return nil, fmt.Errorf("plan: %w", err)
	}
	var last time.Time
	for _, st := range steps {
		for _, c := range st.Changes {
			if c.At.After(last) {
				last = c.At
			}
		}
	}
	quiet := ""
	if !last.IsZero() && w.To.Sub(last) > 24*time.Hour {
		quiet = "the plan tree's last state change before the window's end was " + last.UTC().Format(time.RFC3339)
	}

	type tally struct {
		total, doneInWin, doneLast7 int
		states                      map[string]int
		byDay                       map[string]int
		stuck                       []Reading
	}
	rounds := map[string]*tally{}
	for _, st := range steps {
		r := planRound(st.ID)
		t := rounds[r]
		if t == nil {
			t = &tally{states: map[string]int{}, byDay: map[string]int{}}
			rounds[r] = t
		}
		t.total++
		state, since := st.stateAt(w.To)
		t.states[state]++
		if state == "active" && w.To.Sub(since) > planStuckAfter {
			t.states["stuck"]++
			days := w.To.Sub(since).Hours() / 24
			t.stuck = append(t.stuck, finish(Reading{Name: "plan_step_stuck_days", Labels: map[string]string{"round": r, "step": st.ID},
				Value: &days, Unit: "days", Samples: 1, Window: w,
				Definition: planDef("steps active at the window's end whose last state change is more than 7 days before it; value = days since that change")}, false))
		}
		for _, c := range st.Changes {
			if c.To != "done" {
				continue
			}
			if in(c.At, w) {
				t.doneInWin++
				t.byDay[c.At.In(Zone).Format("2006-01-02")]++
			}
			if !c.At.Before(w.To.Add(-planStuckAfter)) && c.At.Before(w.To) {
				t.doneLast7++
			}
		}
	}
	ids := sortedKeys(rounds)

	var done, stepsOut, stuck, progress, eta []Reading
	for _, r := range ids {
		t := rounds[r]
		rl := map[string]string{"round": r}
		nd := finish(Reading{Name: "plan_nodes_done", Labels: rl, Value: count(t.doneInWin), Unit: "count", Samples: t.doneInWin, Window: w, Note: quiet,
			Definition: planDef("state changes to done in the window, by round")}, false)
		measuredZero(&nd)
		done = append(done, nd)

		for _, state := range []string{"total", "planned", "active", "stuck", "stopped", "done", "dropped"} {
			n := t.states[state]
			if state == "total" {
				n = t.total
			}
			ps := finish(Reading{Name: "plan_steps", Labels: map[string]string{"round": r, "state": state}, Value: count(n), Unit: "count", Samples: t.total, Window: w, Note: quiet,
				Definition: planDef("steps created before the window's end, by round and their state at it; total = all of them; stuck = active with no state change for more than 7 days (also counted in active)")}, false)
			stepsOut = append(stepsOut, ps)
		}
		stuck = append(stuck, t.stuck...)

		live := t.total - t.states["dropped"]
		pn := fmt.Sprintf("done %d of %d", t.states["done"], live)
		if len(t.byDay) > 0 {
			parts := make([]string, 0, len(t.byDay))
			for _, d := range sortedKeys(t.byDay) {
				parts = append(parts, fmt.Sprintf("%s %d", d, t.byDay[d]))
			}
			pn += "; done by day: " + strings.Join(parts, ", ")
		}
		progress = append(progress, finish(Reading{Name: "plan_round_progress", Labels: rl, Value: ratio(t.states["done"], live), Unit: "ratio", Samples: live, Window: w, Note: joinNotes(pn, quiet),
			Definition: planDef("done / (total - dropped) at the window's end, by round; the note gives the changes to done in the window by day in " + Zone.String())}, false))

		remaining := live - t.states["done"]
		ed := planDef(fmt.Sprintf("remaining (total - dropped - done) / (changes to done in the 7 days before the window's end / 7), by round; unmeasured when those are fewer than %d", planEtaFloor))
		er := Reading{Name: "plan_round_eta_days", Labels: rl, Unit: "days", Samples: t.doneLast7, Window: w, Definition: ed,
			Note: fmt.Sprintf("remaining %d, done in the last 7 days %d", remaining, t.doneLast7)}
		switch {
		case remaining == 0:
			er.Value, er.Samples = count(0), 1
		case t.doneLast7 < planEtaFloor:
			er.Samples = 0
			er.Note += fmt.Sprintf(", fewer than %d", planEtaFloor)
		default:
			v := float64(remaining) / (float64(t.doneLast7) / 7)
			er.Value = &v
		}
		eta = append(eta, finish(er, false))
	}
	if len(ids) == 0 {
		for _, n := range names {
			done = append(done, finish(Reading{Name: n, Window: w, Definition: planDef(""), Note: "no plan step was created before the window's end"}, false))
		}
	}
	if len(stuck) == 0 && len(ids) > 0 {
		z := finish(Reading{Name: "plan_step_stuck_days", Unit: "days", Window: w, Note: "no step is stuck at the window's end",
			Definition: planDef("steps active at the window's end whose last state change is more than 7 days before it; value = days since that change")}, false)
		measuredZero(&z)
		stuck = append(stuck, z)
	}
	sort.SliceStable(stuck, func(i, j int) bool {
		return stuck[i].Labels["step"] < stuck[j].Labels["step"]
	})
	out := append(done, stepsOut...)
	out = append(out, stuck...)
	out = append(out, progress...)
	return append(out, eta...), nil
}
