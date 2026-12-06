package evalreadings

import (
	"fmt"
	"slices"
	"strings"
	"time"
)

// HintAdoptionDefinitionVersion is the version of guard_hint_adoption_ratio.
const HintAdoptionDefinitionVersion = "1"

// adoptHintKinds are the ledger hints of infra agent-config/claude/hooks
// (ledger-stop-hint.py and its work-trailer sibling) whose adoption is read:
// each asks the session to touch its own line's ledger.
var adoptHintKinds = []string{"ledger-unchanged", "ledger-wait-overdue", "ledger-work-unmatched"}

// hintAdoptWithin is how long after a hint an act still counts as its adoption.
const hintAdoptWithin = 60 * time.Minute

// ledgerWriteType is the event a ledger entry write appends (ledger.EventType).
const ledgerWriteType = "ledger_entry_written"

// hintAdoptionReadings: guard_hint_adoption_ratio, one row per ledger hint
// kind (labels.hint): of the hints of that kind in the window, the share the
// same session adopted within 60 minutes, by writing a ledger entry (the
// ledger takes a write only from the thread sitting the line, so any write
// is its own line's) or by a commit whose Claude-Session is the session and
// whose Work trailer names a work id of an item of a line that session has
// written. A kind no hook had recorded before the window's end has no row,
// as guard_hints.
func (s ledgerSource) hintAdoptionReadings(w Window) ([]Reading, error) {
	const src = "event ledger guard.hint.recorded, ledger_entry_written and the lineage's agent commits (Claude-Session, Work trailers)"
	d := def(src, fmt.Sprintf("hints of the kind in the window, counted as guard_hints counts them; adopted when within %d minutes after the hint the same session (thread:<session>) wrote a ledger entry, or made a commit (commit time; push time is not recorded) whose Claude-Session is the session and whose Work trailer names a work id any version of an item of a line the session has ever written names; ratio adopted / hints, too_few under %d hints. A session that never wrote a ledger has no line, so only a ledger write adopts its hint", int(hintAdoptWithin/time.Minute), RatioMinSamples))
	d.Version, d.Code = HintAdoptionDefinitionVersion, "api/internal/evalreadings/hintadoption.go"
	unmeasured := func(note string) []Reading {
		return []Reading{finish(Reading{Name: "guard_hint_adoption_ratio", Unit: "ratio", Window: w, Definition: d, Note: note}, false)}
	}
	seen, in, err := s.guardHintRows(w)
	if err != nil {
		return nil, err
	}
	var kinds []string
	for _, k := range adoptHintKinds {
		if seen[k] {
			kinds = append(kinds, k)
		}
	}
	if len(kinds) == 0 {
		return unmeasured("no hook had recorded a ledger hint before the window's end"), nil
	}
	writes, err := s.ofType(ledgerWriteType, time.Time{}, farFuture)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", ledgerWriteType, err)
	}
	// What each thread wrote, the lines it wrote and every line's work ids.
	writesBy := map[string][]time.Time{}
	linesOf := map[string]map[string]bool{}
	workOf := map[string]map[string]bool{}
	for _, r := range writes {
		line := str(r.Body, "line")
		if line == "" {
			line = strings.TrimPrefix(r.Stream, "ledger:")
		}
		if r.Actor != "" {
			writesBy[r.Actor] = append(writesBy[r.Actor], r.At)
			if line != "" {
				if linesOf[r.Actor] == nil {
					linesOf[r.Actor] = map[string]bool{}
				}
				linesOf[r.Actor][line] = true
			}
		}
		if ws, ok := r.Body["work"].([]any); ok && line != "" {
			if workOf[line] == nil {
				workOf[line] = map[string]bool{}
			}
			for _, x := range ws {
				if id, ok := x.(string); ok && id != "" {
					workOf[line][id] = true
				}
			}
		}
	}
	commitsBy := map[string][]AgentCommit{}
	note := ""
	if s.agentCommits == nil {
		note = "the agent commits (lineage) are not lent to the readout on this platform: only ledger writes adopt"
	} else {
		for _, c := range s.agentCommits(90) {
			if c.Session != "" && len(c.Work) > 0 {
				commitsBy[c.Session] = append(commitsBy[c.Session], c)
			}
		}
	}
	adopted := func(h guardHint) bool {
		thread := "thread:" + h.session
		within := func(t time.Time) bool { return !t.Before(h.at) && t.Sub(h.at) <= hintAdoptWithin }
		if slices.ContainsFunc(writesBy[thread], within) {
			return true
		}
		for _, c := range commitsBy[h.session] {
			if !within(c.At) {
				continue
			}
			for line := range linesOf[thread] {
				if slices.ContainsFunc(c.Work, func(id string) bool { return workOf[line][id] }) {
					return true
				}
			}
		}
		return false
	}
	type pair struct{ yes, all int }
	by := map[string]pair{}
	for _, h := range in {
		if !slices.Contains(kinds, h.kind) {
			continue
		}
		p := by[h.kind]
		p.all++
		if adopted(h) {
			p.yes++
		}
		by[h.kind] = p
	}
	out := make([]Reading, 0, len(kinds))
	for _, k := range kinds {
		p := by[k]
		n := fmt.Sprintf("%d of %d hints adopted within %d minutes", p.yes, p.all, int(hintAdoptWithin/time.Minute))
		if note != "" {
			n += "; " + note
		}
		out = append(out, finish(Reading{Name: "guard_hint_adoption_ratio", Labels: map[string]string{"hint": k}, Value: ratio(p.yes, p.all), Unit: "ratio",
			Samples: p.all, MinSamples: RatioMinSamples, Window: w, Definition: d, Note: n}, false))
	}
	return out, nil
}
