package lawstore

import (
	"context"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The register as the Owner reads it (closed loop, standard 2: on a page he
// reads how many standards of a law are reached, missed and unmeasured).
//
// Each law's standards are its own (lawstandards.go), graded by the audit's
// newest verify conclusion on <law>/<standard id>. The plan tree's law items
// were read here until the tree stopped taking writes (5-approvals/I5,
// 2026-12-07); no current law read its numbers from one. The four grades
// fold into three numbers as the audit line set (2026-11-24): 达到 is
// reached; 部分 and 没达到 are missed; 没核, or no conclusion, is unmeasured.

// LawStep is one standard of a law and its latest judgement.
type LawStep struct {
	// Standard is the standard's id (lawstandards.go).
	Standard string `json:"standard_id,omitempty"`
	// Measure is how the standard is measured, in full (titles clip).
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

// LawView is a law as the register holds it, with its standards' numbers.
type LawView struct {
	Law
	State  string     `json:"state"` // 现行 (the view leaves out 废止; LAW-1 四)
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

// LawsView is the register, by number, with each law's numbers.
func LawsView(ctx context.Context, db eventlog.DB) ([]LawView, error) {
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
	var names []string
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
		names = append(names, standardKeys(l)...)
		out = append(out, v)
	}
	grades, err := readStandardGrades(ctx, db, names)
	if err != nil {
		return nil, err
	}
	since := standardsSince(records)
	for i := range out {
		steps := standardSteps(out[i].Law, grades, since)
		if len(steps) == 0 {
			continue
		}
		out[i].Counts = &LawCounts{}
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
