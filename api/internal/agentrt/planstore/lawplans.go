package planstore

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The plan's side of a law (contract, 2026-11-30: the plan tree is the
// approvals line's since the handover; legislation's register reads a law's
// plan item through this, not the plan's tables). A law's approved card made
// one plan item whose title carries the card's id (LawTitle), with one step
// per standard; the audit line's conclusion and attribution on each step are
// recorded as plan_step_judged and plan_step_attributed (stepjudgement.go).

// The two step events the register reads.
const (
	TypeStepJudged     = "plan_step_judged"
	TypeStepAttributed = "plan_step_attributed"
)

// LawPlanStep is one standard's step and the latest judgement on it, as
// written: how the grades count is the register's to say.
type LawPlanStep struct {
	Node        string
	Title       string
	Grade       string // as judged (达到, 部分, 没达到, 没核); empty when not judged
	Version     string
	Attribution *LawStepAttribution
}

// LawStepAttribution is the latest attribution on a step.
type LawStepAttribution struct {
	Category, Cause, Destination, Version string
}

// LawPlan is the plan item an approved law card made, and its live steps in
// order (a dropped step is left out).
type LawPlan struct {
	Item  string
	Steps []LawPlanStep
}

// LawPlans reads, in one transaction, the plan item of each approval id that
// made one, keyed by the id; an id with no item is absent.
func LawPlans(ctx context.Context, db eventlog.DB, approvalIDs []string) (map[string]LawPlan, error) {
	out := map[string]LawPlan{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		judged, err := eventlog.LatestByKey(ctx, tx, TypeStepJudged, "step", time.Time{})
		if err != nil {
			return err
		}
		attributed, err := eventlog.LatestByKey(ctx, tx, TypeStepAttributed, "step", time.Time{})
		if err != nil {
			return err
		}
		str := func(b map[string]any, k string) string { v, _ := b[k].(string); return v }
		grade := map[string][2]string{}
		for _, r := range judged {
			grade[str(r.Body, "step")] = [2]string{str(r.Body, "grade"), str(r.Body, "version")}
		}
		attribution := map[string]*LawStepAttribution{}
		for _, r := range attributed {
			attribution[str(r.Body, "step")] = &LawStepAttribution{Category: str(r.Body, "category"), Cause: str(r.Body, "cause"),
				Destination: str(r.Body, "destination"), Version: str(r.Body, "version")}
		}
		for _, id := range approvalIDs {
			if id == "" {
				continue
			}
			var item string
			err := tx.QueryRow(ctx, `SELECT plan_node_id FROM agentrt.plan_node WHERE node_kind = 'item' AND strpos(title, $1) > 0
			  ORDER BY created_at DESC LIMIT 1`, id).Scan(&item)
			if err == pgx.ErrNoRows {
				continue
			}
			if err != nil {
				return err
			}
			p := LawPlan{Item: item}
			rows, err := tx.Query(ctx, `SELECT plan_node_id, title FROM agentrt.plan_node WHERE parent_plan_node_id = $1
			  AND node_kind = 'step' AND state IS DISTINCT FROM 'dropped' ORDER BY ordinal`, item)
			if err != nil {
				return err
			}
			for rows.Next() {
				var st LawPlanStep
				if err := rows.Scan(&st.Node, &st.Title); err != nil {
					rows.Close()
					return err
				}
				if g, ok := grade[st.Node]; ok {
					st.Grade, st.Version = g[0], g[1]
				}
				st.Attribution = attribution[st.Node]
				p.Steps = append(p.Steps, st)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
			out[id] = p
		}
		return nil
	})
	return out, err
}
