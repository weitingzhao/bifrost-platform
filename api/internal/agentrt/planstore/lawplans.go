package planstore

import (
	"context"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A law standard's grade, read by legislation's register (lawstore,
// lawstandards.go): the audit's newest verify conclusion on the standard.
// The law items the plan tree recorded per card, and their read LawPlans,
// went with the tree's writes (I5 step 1, 2026-12-06): the register is the
// laws' one home (LAW-18).

// LawStandardSubject is the audit's subject kind for a conclusion on one
// law's standard: id <law>/<standard id>, e.g. LAW-6/s2.
const LawStandardSubject = "law_standard"

// LawStepAttribution is the latest attribution on a step and when it was
// recorded; By is the audit thread when it came with a verify conclusion,
// empty when from a note.
type LawStepAttribution struct {
	Category, Cause, Destination, Version string
	By                                    string
	At                                    time.Time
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
	if len(standards) == 0 {
		return out, nil
	}
	// One read of every law_standard conclusion, then the names picked: a
	// read per standard scanned the verify bodies once each, over a hundred
	// scans for the register (1-plan/I38: GET /laws p90 6.5 s).
	all, err := NewestConclusions(ctx, db, LawStandardSubject)
	if err != nil {
		return nil, err
	}
	for _, id := range standards {
		if c, ok := all[id]; ok && id != "" {
			out[id] = StandardGrade{Grade: c.Verdict, By: c.By, At: c.At, Ref: c.Artifact, Attribution: attributionOf(c)}
		}
	}
	return out, nil
}
