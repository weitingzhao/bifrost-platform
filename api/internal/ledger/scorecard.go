package ledger

import (
	"context"
	"slices"
	"sort"
	"time"
)

// The sources of a scorecard row's score.
const (
	// ScoreReading: the standard's bound reading, its newest value.
	ScoreReading = "reading"
	// ScoreAudit: the audit's newest conclusion (达到, 部分, 没达到) on the
	// standard itself or on a verification (how audit) citing it.
	ScoreAudit = "audit"
	// ScoreSelf: nothing scores it; the line's own measure text says how.
	ScoreSelf = "self"
)

// ReadingPoint is a reading's value over one day and when that day ended.
type ReadingPoint struct {
	Value float64   `json:"value"`
	At    time.Time `json:"at"`
}

// ScoreRow is one standard of the line's scorecard (5-approvals/I41). Score
// is the reading's value (a number), the audit's verdict (a string) or null;
// At is when the day the value covers ended, or when the audit concluded.
// Previous is the reading's value over the day before, null when the
// platform gives none (always for audit and self). Target, Better and Unit
// are the reading's. Met says whether the score meets the standard: a
// reading's score at or over its target when better is higher, at or under
// when lower; the audit's 达到 (and false for 部分 or 没达到); null with no
// score or nothing to judge it by (5-approvals/I45).
type ScoreRow struct {
	ID       string        `json:"id"`
	Title    string        `json:"title"`
	Score    any           `json:"score"`
	Previous *ReadingPoint `json:"previous"`
	Source   string        `json:"source"`
	Target   *float64      `json:"target"`
	Better   string        `json:"better"`
	Unit     string        `json:"unit"`
	At       *time.Time    `json:"at"`
	Met      *bool         `json:"met"`
}

// scorecard is a row per standard of the line, in id order, from the page's
// standard views (their readings already read).
func (rt Routes) scorecard(ctx context.Context, line string, standards []StandardView, latest map[string]Version) []ScoreRow {
	out := []ScoreRow{}
	for _, sv := range standards {
		v, ok := latest[sv.ID]
		if !ok || v.Line != line || v.Kind != KindStandard || v.Dropped != "" || v.Archived != "" {
			continue
		}
		row := ScoreRow{ID: sv.ID, Title: sv.Title, Source: ScoreSelf}
		if v.Reading != nil {
			row.Source, row.Unit, row.Better = ScoreReading, v.Reading.Unit, v.Reading.Better
			if row.Better == "" {
				row.Better = "lower"
			}
			t := v.Reading.Target
			row.Target = &t
			if sv.Reading != nil && sv.Reading.Value != nil {
				row.Score = *sv.Reading.Value
				row.Met = metReading(*sv.Reading.Value, t, row.Better)
			}
			if rt.Evidence.ReadingBefore != nil {
				at, prev := rt.readingBefore(ctx, *v.Reading)
				if row.Score != nil && !at.IsZero() {
					row.At = &at
				}
				row.Previous = prev
			}
			out = append(out, row)
			continue
		}
		if verdict, ok := rt.auditOfStandard(ctx, sv.ID, latest); ok {
			at := verdict.At
			row.Source, row.Score, row.At = ScoreAudit, verdict.Verdict, &at
			row.Met = metAudit(verdict.Verdict)
		}
		out = append(out, row)
	}
	return out
}

// auditOfStandard is the audit's newest conclusion on a standard: on the
// standard itself, or on a verification checked by the audit (how audit)
// that cites it.
func (rt Routes) auditOfStandard(ctx context.Context, id string, latest map[string]Version) (Verdict, bool) {
	if rt.Evidence.Audit == nil {
		return Verdict{}, false
	}
	refs := []string{id}
	for vid, v := range latest {
		if v.Kind == KindVerification && v.How == HowAudit && slices.Contains(v.Standards, id) {
			refs = append(refs, vid)
		}
	}
	rest := refs[1:]
	sort.Slice(rest, func(i, j int) bool { return lineIDLess(rest[i], rest[j]) })
	var best Verdict
	found := false
	for _, ref := range refs {
		v, ok, err := rt.Evidence.Audit(ctx, ref)
		if err != nil || !ok {
			continue
		}
		if !found || v.At.After(best.At) {
			best, found = v, true
		}
	}
	return best, found
}

// readingBefore reads a reading's day end and previous value within the
// page's deadline for readings (as reading does): one not ready by then has
// no previous on this page, and its computation goes on.
func (rt Routes) readingBefore(ctx context.Context, r ReadingRef) (time.Time, *ReadingPoint) {
	if at, set := ctx.Value(readingDeadlineKey{}).(time.Time); set {
		var cancel context.CancelFunc
		ctx, cancel = context.WithDeadline(ctx, at)
		defer cancel()
	}
	at, prev, err := rt.Evidence.ReadingBefore(ctx, r)
	if err != nil {
		return at, nil
	}
	return at, prev
}

// metReading judges a reading's value against its target by better; null
// when better is neither higher nor lower.
func metReading(value, target float64, better string) *bool {
	var met bool
	switch better {
	case "higher":
		met = value >= target
	case "lower":
		met = value <= target
	default:
		return nil
	}
	return &met
}

// metAudit is the audit's verdict as met: 达到 true, 部分 and 没达到 false,
// anything else null.
func metAudit(verdict string) *bool {
	var met bool
	switch verdict {
	case auditReached:
		met = true
	case auditPartly, auditMissed:
	default:
		return nil
	}
	return &met
}
