package planstore

import (
	"context"
	"regexp"
	"strings"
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
//
// The grade is the newest audit verify conclusion (audit.conclusion/v1 by a
// thread seated in the audit) about the step (subject plan_step, id the step)
// or about its standard (subject law_standard, id <law>/<standard id>, the
// law as the item's title names it); GradeFrom is "verify", GradeRef the
// conclusion's artifact. With none, the step's legacy plan_step_judged
// record (written from audit notes up to 2026-12-02) is read, GradeFrom
// "legacy", Version the standard version that note named, GradeBy empty (all
// were the audit's). GradeAt is when either was stored.
type LawPlanStep struct {
	Node        string
	Title       string
	Grade       string // as judged (达到, 部分, 没达到, 没核); empty when not judged
	Version     string
	GradeFrom   string // verify, legacy, or empty when not judged
	GradeBy     string
	GradeAt     time.Time
	GradeRef    string
	Attribution *LawStepAttribution
}

// The sources a step's grade comes from.
const (
	GradeFromVerify = "verify"
	GradeFromLegacy = "legacy"
	// LawStandardSubject is the audit's subject kind for a conclusion on
	// one law's standard: id <law>/<standard id>, e.g. LAW-6/s2.
	LawStandardSubject = "law_standard"
)

// LawStepAttribution is the latest attribution on a step and when it was
// recorded; By is the audit thread when it came with a verify conclusion,
// empty when from a note.
type LawStepAttribution struct {
	Category, Cause, Destination, Version string
	By                                    string
	At                                    time.Time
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
		legacy := map[string]LawPlanStep{}
		for _, r := range judged {
			legacy[str(r.Body, "step")] = LawPlanStep{Grade: str(r.Body, "grade"), Version: str(r.Body, "version"), GradeFrom: GradeFromLegacy, GradeAt: r.At}
		}
		attribution := map[string]*LawStepAttribution{}
		for _, r := range attributed {
			attribution[str(r.Body, "step")] = &LawStepAttribution{Category: str(r.Body, "category"), Cause: str(r.Body, "cause"),
				Destination: str(r.Body, "destination"), Version: str(r.Body, "version"), At: r.At}
		}
		for _, id := range approvalIDs {
			if id == "" {
				continue
			}
			var item, title string
			err := tx.QueryRow(ctx, `SELECT plan_node_id, title FROM agentrt.plan_node WHERE node_kind = 'item' AND strpos(title, $1) > 0
			  ORDER BY created_at DESC LIMIT 1`, id).Scan(&item, &title)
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
				st.Attribution = attribution[st.Node]
				p.Steps = append(p.Steps, st)
			}
			rows.Close()
			if err := rows.Err(); err != nil {
				return err
			}
			law := lawOfTitle(title)
			for i := range p.Steps {
				st := &p.Steps[i]
				c, ok, err := newestConclusion(ctx, tx, AuditSubjectKind, st.Node)
				if err != nil {
					return err
				}
				if sid := standardOfTitle(st.Title); law != "" && sid != "" {
					cs, oks, err := newestConclusion(ctx, tx, LawStandardSubject, law+"/"+sid)
					if err != nil {
						return err
					}
					if oks && (!ok || cs.At.After(c.At)) {
						c, ok = cs, true
					}
				}
				switch g, old := legacy[st.Node]; {
				case ok:
					st.Grade, st.GradeFrom, st.GradeBy, st.GradeAt, st.GradeRef = c.Verdict, GradeFromVerify, c.By, c.At, c.Artifact
					if a := attributionOf(c); a != nil && (st.Attribution == nil || a.At.After(st.Attribution.At)) {
						st.Attribution = a
					}
				case old:
					st.Grade, st.Version, st.GradeFrom, st.GradeBy, st.GradeAt = g.Grade, g.Version, g.GradeFrom, g.GradeBy, g.GradeAt
				}
			}
			out[id] = p
		}
		return nil
	})
	return out, err
}

// lawOfTitle is the law a law item's title names first (LawTitle: 「LAW-6
// 修改（…）」), "" for a new law not yet numbered or a batch item.
func lawOfTitle(title string) string {
	if m := lawName.FindStringSubmatch(title); m != nil {
		return m[1]
	}
	return ""
}

var lawName = regexp.MustCompile(`^((?:LAW|CORE|ZONE|DAO)-[0-9]+)\s`)

// standardOfTitle is a law step's standard id, the part of its title before
// 「：」 (LawStepTitle).
func standardOfTitle(title string) string {
	id, _, ok := strings.Cut(title, "：")
	if !ok {
		return ""
	}
	return strings.TrimSpace(id)
}

// attributionOf is a verify conclusion's attribution as a step's, nil when
// it carries none.
func attributionOf(c Conclusion) *LawStepAttribution {
	a := c.Attribution
	if a == nil || a.Cause == "" && a.To == "" && a.Note == "" {
		return nil
	}
	return &LawStepAttribution{Category: a.Cause, Cause: a.Note, Destination: a.To, By: c.By, At: c.At}
}

// StandardGrade is the audit's newest verify conclusion on one law's
// standard (subject law_standard), with its attribution.
type StandardGrade struct {
	Grade       string
	By          string
	At          time.Time
	Ref         string
	Attribution *LawStepAttribution
}

// LawStandardGrades reads, in one transaction, the newest audit verify
// conclusion on each standard named <law>/<standard id> (LAW-6/s2), keyed by
// that name; a standard with none is absent. It needs no plan item: the
// register names a law's standards itself (audit, 2026-12-04: no law in
// force had a plan item).
func LawStandardGrades(ctx context.Context, db eventlog.DB, standards []string) (map[string]StandardGrade, error) {
	out := map[string]StandardGrade{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		for _, id := range standards {
			if id == "" {
				continue
			}
			c, ok, err := newestConclusion(ctx, tx, LawStandardSubject, id)
			if err != nil {
				return err
			}
			if ok {
				out[id] = StandardGrade{Grade: c.Verdict, By: c.By, At: c.At, Ref: c.Artifact, Attribution: attributionOf(c)}
			}
		}
		return nil
	})
	return out, err
}
