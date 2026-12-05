package ledger

import (
	"context"
	"fmt"
	"slices"
	"strings"
)

// What measures an item's landing, as ItemView.MeasuredBy and
// Rollup.MeasuredBy say it.
const (
	MeasuredByReading = "reading"
	MeasuredByCommits = "commits"
	MeasuredBySelf    = "self"
	MeasuredByNone    = "none"
)

// measuredBy says what measures an item's landing: a standard it cites that
// is bound to a reading first, then its commits, then its own measure text.
func measuredBy(e Entry, latest map[string]Version) string {
	for _, s := range e.Standards {
		if st, ok := latest[s]; ok && st.Kind == KindStandard && st.Reading != nil {
			return MeasuredByReading
		}
	}
	switch {
	case len(e.Work) > 0 || len(e.Commits) > 0:
		return MeasuredByCommits
	case strings.TrimSpace(e.Measure) != "":
		return MeasuredBySelf
	}
	return MeasuredByNone
}

// gate keeps an item whose commits are all live pending while a standard it
// cites is bound to a reading that does not meet its target now: landing is
// measured by the reading, not by the commits reaching PROD. Readings are
// read once a page (cache, by standard id). Each such reading joins the
// item's evidence.
func (rt Routes) gate(ctx context.Context, st *State, standards []string, latest map[string]Version, cache map[string]*ReadingView) {
	var short []string
	for _, s := range standards {
		sv, ok := latest[s]
		if !ok || sv.Kind != KindStandard || sv.Reading == nil {
			continue
		}
		rv, seen := cache[s]
		if !seen {
			rv = rt.reading(ctx, sv.Reading)
			cache[s] = rv
		}
		st.Evidence = append(st.Evidence, EvidenceRef{Kind: "reading", Ref: s, Note: rv.Status + ": " + rv.Reason})
		if rv.Status != StateOK {
			short = append(short, fmt.Sprintf("%s %s (%s)", s, rv.Status, rv.Reason))
		}
	}
	if len(short) == 0 {
		return
	}
	st.Status = StatePending
	st.Reason += "; landing waits on the reading of " + strings.Join(short, ", ")
}

// sharedWork are the item's Work ids that another open item of the same line
// also names: every commit carrying such an id counts for both items.
func sharedWork(e Entry, others map[string]Version) []string {
	var out []string
	for _, w := range e.Work {
		for id, o := range others {
			if id == e.ID || o.Line != e.Line || o.Kind != KindItem || o.Dropped != "" || o.HandedTo != nil {
				continue
			}
			if slices.Contains(o.Work, w) {
				out = append(out, fmt.Sprintf("%s (also %s)", w, id))
				break
			}
		}
	}
	return out
}
