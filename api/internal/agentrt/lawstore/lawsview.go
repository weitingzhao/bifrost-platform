package lawstore

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The register as the Owner reads it (closed loop, standard 2: on a page he
// reads how many standards of a law are reached, missed and unmeasured).
//
// The audit line writes one conclusion per standard's step as a note
// (planstore plannote.go): 「结论 s1：达到|部分|没达到|没核｜标准版本 appr_…｜读数 … @UTC」.
// Such a note is also recorded as plan_step_judged on the step (planstore
// stepjudgement.go), so the latest judgement of each step is read by key
// (eventlog.LatestByKey). The four grades fold into three numbers as the audit line set (2026-11-24):
// 达到 is reached; 部分 and 没达到 are missed; 没核, or no conclusion, is
// unmeasured.

// LawStep is one standard of a law as its plan step and latest judgement
// stand.
type LawStep struct {
	Node    string `json:"plan_node_id"`
	Title   string `json:"title"`
	Grade   string `json:"grade,omitempty"` // 达到, 部分, 没达到, 没核; empty when not judged
	Version string `json:"version,omitempty"`
	// The latest attribution on the step, if any: 法, Agent, 工具 or 没核,
	// with its cause, its destination and the version it was made under.
	Attribution *StepAttribution `json:"attribution,omitempty"`
}

// StepAttribution is the audit line's latest attribution on a step.
type StepAttribution struct {
	Category    string `json:"category"`
	Cause       string `json:"cause,omitempty"`
	Destination string `json:"destination,omitempty"`
	Version     string `json:"version,omitempty"`
}

// LawCounts are the three numbers of a law's standards.
type LawCounts struct {
	Reached    int `json:"reached"`
	Missed     int `json:"missed"`
	Unmeasured int `json:"unmeasured"`
}

// LawView is a law as the register holds it, with the plan item of its
// current version (when an approved card made one) and its numbers.
type LawView struct {
	Law
	State  string     `json:"state"` // 现行 (the view leaves out 废止; LAW-1 四)
	Item   string     `json:"plan_item,omitempty"`
	Counts *LawCounts `json:"counts,omitempty"`
	Steps  []LawStep  `json:"steps,omitempty"`
}

// LawsView is the register, by number, with each law's numbers.
func LawsView(ctx context.Context, db eventlog.DB) ([]LawView, error) {
	var out []LawView
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		laws, err := currentLaws(ctx, tx)
		if err != nil {
			return err
		}
		judged, err := eventlog.LatestByKey(ctx, tx, "plan_step_judged", "step", time.Time{})
		if err != nil {
			return err
		}
		attributed, err := eventlog.LatestByKey(ctx, tx, "plan_step_attributed", "step", time.Time{})
		if err != nil {
			return err
		}
		attribution := map[string]*StepAttribution{}
		for _, r := range attributed {
			s := func(k string) string { v, _ := r.Body[k].(string); return v }
			attribution[s("step")] = &StepAttribution{Category: s("category"), Cause: s("cause"), Destination: s("destination"), Version: s("version")}
		}
		grade := map[string]LawStep{}
		for _, r := range judged {
			s := func(k string) string { v, _ := r.Body[k].(string); return v }
			grade[s("step")] = LawStep{Grade: s("grade"), Version: s("version")}
		}
		for _, l := range laws {
			v := LawView{Law: l, State: LawState(l, time.Now())}
			// A repealed law is not in the register's view: it is not read,
			// cited, enforced or measured: a repealed law does not linger
			// (LAW-1); it stays only in the ledger.
			if v.State == StateRepealed {
				continue
			}
			if l.ApprovalID != "" {
				var item string
				err := tx.QueryRow(ctx, `SELECT plan_node_id FROM agentrt.plan_node WHERE node_kind = 'item' AND strpos(title, $1) > 0
				  ORDER BY created_at DESC LIMIT 1`, l.ApprovalID).Scan(&item)
				if err != nil && err != pgx.ErrNoRows {
					return err
				}
				if item != "" {
					v.Item, v.Counts = item, &LawCounts{}
					rows, err := tx.Query(ctx, `SELECT plan_node_id, title FROM agentrt.plan_node WHERE parent_plan_node_id = $1
					  AND node_kind = 'step' AND state IS DISTINCT FROM 'dropped' ORDER BY ordinal`, item)
					if err != nil {
						return err
					}
					for rows.Next() {
						var st LawStep
						if err := rows.Scan(&st.Node, &st.Title); err != nil {
							rows.Close()
							return err
						}
						if g, ok := grade[st.Node]; ok {
							st.Grade, st.Version = g.Grade, g.Version
						}
						st.Attribution = attribution[st.Node]
						switch st.Grade {
						case "达到":
							v.Counts.Reached++
						case "部分", "没达到":
							v.Counts.Missed++
						default:
							v.Counts.Unmeasured++
						}
						v.Steps = append(v.Steps, st)
					}
					rows.Close()
					if err := rows.Err(); err != nil {
						return err
					}
				}
			}
			out = append(out, v)
		}
		return nil
	})
	return out, err
}
