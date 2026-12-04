package lawstore

import (
	"context"
	"strings"
	"sync/atomic"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A law whose current version made no plan item (every law transcribed into
// the register, or added before cards made plan items) still names its
// standards in the register (Law.Standards). The view lists those as the
// law's steps and grades each by the audit's newest verify conclusion about
// it, subject law_standard, id <code>/<standard id> (audit.conclusion/v1).
// The conclusions are the plan side's read (planstore.LawStandardGrades),
// bound by the assembly and read once for the whole view, so this package
// reads no artifact table.

// StandardGrade is the audit's newest conclusion about one standard.
type StandardGrade struct {
	Grade string // 达到, 部分, 没达到, 没核
	By    string
	At    time.Time
	Ref   string // the verify artifact
	// Attribution is the conclusion's attribution, if it carries one.
	Attribution *StepAttribution
}

// StandardGradesOf answers the newest conclusion about each standard named
// <code>/<standard id>, keyed by that name; a standard with none is absent.
type StandardGradesOf func(ctx context.Context, db eventlog.DB, standards []string) (map[string]StandardGrade, error)

var standardGradeSource atomic.Pointer[StandardGradesOf]

// SetStandardGrades binds the conclusion read; unbound, a law's own
// standards are listed and counted unmeasured.
func SetStandardGrades(f StandardGradesOf) {
	if f == nil {
		standardGradeSource.Store(nil)
		return
	}
	standardGradeSource.Store(&f)
}

// GradeSources are the values of LawStep.GradeFrom.
const (
	GradeSourceVerify = "verify"
	GradeSourceLegacy = "legacy"
)

// lawStandard is one standard as the register stores it: an object with id,
// standard and measure (lawcard.go's LawStandard, stored as the card wrote
// it).
type lawStandard struct{ ID, Text, Measure string }

// standardsOf reads the register's standards value; anything else is none.
func standardsOf(v any) []lawStandard {
	raw, _ := v.([]any)
	var out []lawStandard
	for _, r := range raw {
		m, _ := r.(map[string]any)
		id, _ := m["id"].(string)
		text, _ := m["standard"].(string)
		measure, _ := m["measure"].(string)
		if id = strings.TrimSpace(id); id != "" {
			out = append(out, lawStandard{ID: id, Text: strings.TrimSpace(text), Measure: strings.TrimSpace(measure)})
		}
	}
	return out
}

// standardKey is a standard's name in the audit's conclusions.
func standardKey(code, id string) string { return code + "/" + id }

// standardKeys are the names of law l's own standards; none without a code.
func standardKeys(l Law) []string {
	if l.Code == "" {
		return nil
	}
	var out []string
	for _, s := range standardsOf(l.Standards) {
		out = append(out, standardKey(l.Code, s.ID))
	}
	return out
}

// readStandardGrades reads the grades of the standards named, or none when
// the read is unbound or nothing is named.
func readStandardGrades(ctx context.Context, db eventlog.DB, names []string) (map[string]StandardGrade, error) {
	p := standardGradeSource.Load()
	if p == nil || len(names) == 0 {
		return nil, nil
	}
	return (*p)(ctx, db, names)
}

// standardsSince is when each standard's current wording (its standard and
// measure) was first recorded, keyed by law stream and standard id, from the
// register's records in the ledger's order. A record that leaves the
// standard's wording alone (op text, a frame change) does not move it; a
// standard dropped and later named again starts over.
func standardsSince(records []eventlog.Row) map[[2]string]time.Time {
	since := map[[2]string]time.Time{}
	last := map[[2]string]string{}
	present := map[string]map[string]bool{}
	for _, r := range records {
		seen := map[string]bool{}
		for _, s := range standardsOf(r.Body["standards"]) {
			k := [2]string{r.Stream, s.ID}
			if w := s.Text + "\x00" + s.Measure; last[k] != w || !present[r.Stream][s.ID] {
				since[k], last[k] = r.At, w
			}
			seen[s.ID] = true
		}
		present[r.Stream] = seen
	}
	return since
}

// standardSteps are law l's own standards as steps, each with its grade
// from grades when there is one; since is standardsSince.
func standardSteps(l Law, grades map[string]StandardGrade, since map[[2]string]time.Time) []LawStep {
	if l.Code == "" {
		return nil
	}
	sts := standardsOf(l.Standards)
	out := make([]LawStep, 0, len(sts))
	for _, s := range sts {
		st := LawStep{Standard: s.ID, Title: standardTitle(s)}
		if g, ok := grades[standardKey(l.Code, s.ID)]; ok {
			st.Grade, st.GradeFrom, st.GradeBy, st.GradeAt, st.GradeRef, st.Attribution = g.Grade, GradeSourceVerify, g.By, g.At, g.Ref, g.Attribution
			// A conclusion from before the standard's current wording was
			// judged on an older text (the standard keeps its id when the
			// law is amended), so it reads as legacy, not current.
			if from, ok := since[[2]string{LawStream(l.Law), s.ID}]; ok && !g.At.IsZero() && g.At.Before(from) {
				st.GradeFrom = GradeSourceLegacy
			}
		}
		out = append(out, st)
	}
	return out
}

// standardTitle is a standard's step title in the plan's LawStepTitle shape
// (「sN：standard｜量法：measure」), the shape the Console splits; a standard
// with no measure leaves the 量法 part out so the page says it is not written.
func standardTitle(s lawStandard) string {
	t := s.ID + "：" + clip(s.Text, 200)
	if s.Measure != "" {
		t += "｜量法：" + clip(s.Measure, 200)
	}
	return t
}
