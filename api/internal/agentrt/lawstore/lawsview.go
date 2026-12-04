package lawstore

import (
	"context"
	"errors"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The register as the Owner reads it (closed loop, standard 2: on a page he
// reads how many standards of a law are reached, missed and unmeasured).
//
// The audit line writes one conclusion per standard's step as a note; the
// plan tree that holds the steps and their latest conclusions is the
// approvals line's (2026-11-30), so the register reads a law's plan item
// through the plan's published read (planstore.LawPlans), bound by the
// assembly as a LawPlansOf, and never the plan's tables or step events. The
// four grades fold into three numbers as the audit line set (2026-11-24):
// 达到 is reached; 部分 and 没达到 are missed; 没核, or no conclusion, is
// unmeasured.

// LawPlan is the plan item an approved law card made and its live steps in
// order, each with its latest judgement as written.
type LawPlan struct {
	Item  string
	Steps []LawStep
}

// LawPlansOf reads the plan item of each approval id that made one, keyed by
// the id; an id with no item is absent. The assembly binds it to the plan's
// read (server: lawPlans).
type LawPlansOf func(ctx context.Context, db eventlog.DB, approvalIDs []string) (map[string]LawPlan, error)

// ErrPlansUnbound: the register's view was asked for with no plan read bound.
// It is refused rather than shown as if no law had a plan.
var ErrPlansUnbound = errors.New("lawstore: the plan read of the laws view is not bound")

// LawStep is one standard of a law as its plan step and latest judgement
// stand.
type LawStep struct {
	Node string `json:"plan_node_id,omitempty"`
	// Standard is the standard's id when the step is one of the law's own
	// standards (lawstandards.go) rather than a plan step.
	Standard string `json:"standard_id,omitempty"`
	// Measure is how a law's own standard is measured, in full (titles
	// clip); empty for plan steps, whose title carries it.
	Measure string `json:"measure,omitempty"`
	Title   string `json:"title"`
	Grade   string `json:"grade,omitempty"` // 达到, 部分, 没达到, 没核; empty when not judged
	Version string `json:"version,omitempty"`
	// Who graded the step and when, so a page signs the grade: from the audit's
	// verify conclusion (grade_ref is its artifact id) or the legacy note.
	GradeFrom string    `json:"grade_from,omitempty"` // verify or legacy
	GradeBy   string    `json:"grade_by,omitempty"`
	GradeAt   time.Time `json:"grade_at,omitzero"`
	GradeRef  string    `json:"grade_ref,omitempty"`
	// The latest attribution on the step, if any: 法, Agent, 工具 or 没核,
	// with its cause, its destination and the version it was made under.
	Attribution *StepAttribution `json:"attribution,omitempty"`
}

// StepAttribution is the audit line's latest attribution on a step.
type StepAttribution struct {
	Category    string    `json:"category"`
	Cause       string    `json:"cause,omitempty"`
	Destination string    `json:"destination,omitempty"`
	Version     string    `json:"version,omitempty"`
	By          string    `json:"by,omitempty"`
	At          time.Time `json:"at,omitzero"`
}

// LawCounts are the three numbers of a law's standards.
type LawCounts struct {
	Reached    int `json:"reached"`
	Missed     int `json:"missed"`
	Unmeasured int `json:"unmeasured"`
	// Legacy is how many of the reached and missed rest on a legacy grade
	// (LawStep.GradeFrom), judged on an older text of the standard.
	Legacy int `json:"legacy"`
}

// LawView is a law as the register holds it, with the plan item of its
// current version (when an approved card made one) and its numbers.
type LawView struct {
	Law
	State  string     `json:"state"` // 现行 (the view leaves out 废止; LAW-1 四)
	Item   string     `json:"plan_item,omitempty"`
	Counts *LawCounts `json:"counts,omitempty"`
	Steps  []LawStep  `json:"steps,omitempty"`
	// Clauses are the law's clauses with their ids (LAW-1 十).
	Clauses []LawClause `json:"clauses,omitempty"`
	// Domains are the domain ids of the places citing the law or any of its
	// clauses, by the newest citers index (lawcite.go), sorted; null while
	// no index is recorded or the law has no code. DomainsAsOf is when that
	// index was recorded.
	Domains     []string `json:"domains"`
	DomainsAsOf string   `json:"domains_as_of,omitempty"`
}

// citingDomains are the sorted domain ids citing code in the index.
func citingDomains(s storedIndex, code string) []string {
	seen := map[string]bool{}
	out := []string{}
	for _, r := range citersOf(s, code) {
		if r.Domain != "" && !seen[r.Domain] {
			seen[r.Domain] = true
			out = append(out, r.Domain)
		}
	}
	sort.Strings(out)
	return out
}

// LawsView is the register, by number, with each law's numbers; plans is
// the plan's side (nil refuses with ErrPlansUnbound).
func LawsView(ctx context.Context, db eventlog.DB, plans LawPlansOf) ([]LawView, error) {
	if plans == nil {
		return nil, ErrPlansUnbound
	}
	var laws []Law
	var index storedIndex
	var indexAt time.Time
	var indexed bool
	var records []eventlog.Row
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		if laws, err = currentLaws(ctx, tx); err != nil {
			return err
		}
		if index, indexAt, indexed, err = lastIndex(ctx, tx); err != nil {
			return err
		}
		records, err = eventlog.OfType(ctx, tx, "law_recorded", time.Time{}, eventlog.Now(ctx).Add(time.Minute))
		return err
	}); err != nil {
		return nil, err
	}
	var out []LawView
	var ids []string
	for _, l := range laws {
		v := LawView{Law: l, State: LawState(l, time.Now()), Clauses: Clauses(l.Code, l.Text)}
		if indexed && l.Code != "" {
			v.Domains, v.DomainsAsOf = citingDomains(index, l.Code), indexAt.UTC().Format(time.RFC3339)
		}
		// A repealed law is not in the register's view: it is not read,
		// cited, enforced or measured: a repealed law does not linger
		// (LAW-1); it stays only in the ledger.
		if v.State == StateRepealed {
			continue
		}
		if l.ApprovalID != "" {
			ids = append(ids, l.ApprovalID)
		}
		out = append(out, v)
	}
	plan := map[string]LawPlan{}
	if len(ids) > 0 {
		var err error
		if plan, err = plans(ctx, db, ids); err != nil {
			return nil, err
		}
	}
	// The laws whose standards are not plan steps are graded by name, in
	// one read for the view.
	ownSteps := func(i int) bool {
		p, ok := plan[out[i].ApprovalID]
		return out[i].ApprovalID == "" || !ok || p.Item == "" || len(p.Steps) == 0
	}
	var names []string
	for i := range out {
		if ownSteps(i) {
			names = append(names, standardKeys(out[i].Law)...)
		}
	}
	grades, err := readStandardGrades(ctx, db, names)
	if err != nil {
		return nil, err
	}
	since := standardsSince(records)
	for i := range out {
		p, ok := plan[out[i].ApprovalID]
		steps := p.Steps
		if ownSteps(i) {
			own := standardSteps(out[i].Law, grades, since)
			if len(own) == 0 {
				if ok && p.Item != "" {
					out[i].Item, out[i].Counts = p.Item, &LawCounts{}
				}
				continue
			}
			steps = own
		}
		out[i].Item, out[i].Counts = p.Item, &LawCounts{}
		for _, st := range steps {
			switch st.Grade {
			case "达到":
				out[i].Counts.Reached++
			case "部分", "没达到":
				out[i].Counts.Missed++
			default:
				out[i].Counts.Unmeasured++
			}
			if st.GradeFrom == GradeSourceLegacy && (st.Grade == "达到" || st.Grade == "部分" || st.Grade == "没达到") {
				out[i].Counts.Legacy++
			}
			out[i].Steps = append(out[i].Steps, st)
		}
	}
	return out, nil
}
