package evalreadings

import (
	"fmt"
	"strings"
	"time"
)

// GuardHintsDefinitionVersion is the version of guard_hints and
// progress_reply_no_brief_ratio.
const GuardHintsDefinitionVersion = "2"

// The hint kinds progress-ask-hint.py gives after a progress question: the
// reply before it named a #brief address or did not.
const (
	hintReplyBrief   = "progress-reply-brief"
	hintReplyNoBrief = "progress-reply-no-brief"
)

type guardHint struct {
	kind, session string
	at            time.Time
}

// guardHintRows reads every hint the ledger kept up to the window's end,
// deduplicated as bus/guardhint records them (kind, session, host,
// hinted_at), and placed by hinted_at, or by the time it was posted when it
// names none. seen is every kind recorded before the window's end; in, the
// hints inside the window. Rows are posted after the hint, so the read runs
// to farFuture and places each row by its own time.
func (s ledgerSource) guardHintRows(w Window) (seen map[string]bool, in []guardHint, err error) {
	rows, err := s.ofType("guard.hint.recorded", time.Time{}, farFuture)
	if err != nil {
		return nil, nil, fmt.Errorf("guard.hint.recorded: %w", err)
	}
	seen = map[string]bool{}
	dup := map[string]bool{}
	for _, r := range rows {
		kind, session := str(r.Body, "hint"), str(r.Body, "session")
		if kind == "" || selfTestSessions[session] {
			continue
		}
		at, ok := instant(r.Body, "hinted_at")
		if ok {
			key := strings.Join([]string{kind, session, str(r.Body, "host"), at.UTC().Format(time.RFC3339Nano)}, "|")
			if dup[key] {
				continue
			}
			dup[key] = true
		} else {
			at = r.At
		}
		if !at.Before(w.To) {
			continue
		}
		seen[kind] = true
		if !at.Before(w.From) {
			in = append(in, guardHint{kind: kind, session: session, at: at})
		}
	}
	return seen, in, nil
}

// guardHintReadings: guard_hints, the hints agent hooks gave in the window,
// one row per kind (labels.hint); and progress_reply_no_brief_ratio, the
// share of replies to a progress question that named no #brief address,
// in all and by the roster domain of the replying session.
//
// A kind no hook had recorded before the window's end has no row: bound by
// its label it reads unmeasured, not 0, so a kind a hook has not shipped yet
// is not a measured zero. A kind recorded before and not in the window reads
// a measured 0. Hints are probes (bus/guardhint): they refuse nothing.
func (s ledgerSource) guardHintReadings(w Window) ([]Reading, error) {
	const src = "event ledger guard.hint.recorded (one per hint a hook gave, POST /api/v1/bus/guard-hints; infra agent-config/claude/hooks)"
	hd := def(src, "distinct (hint, session, host, hinted_at) placed by hinted_at (by posting time when it names none) in the window, session not \"-\" or \"s\"; one row per hint kind recorded before the window's end, labels.hint the hook's kind")
	hd.Version, hd.Code = GuardHintsDefinitionVersion, "api/internal/evalreadings/guardhints.go"
	rd := lineDef(src+" and owner_said's transcript-to-thread pairs",
		hintReplyNoBrief+" / ("+hintReplyBrief+" + "+hintReplyNoBrief+") in the window, counted as guard_hints counts them; too_few under "+fmt.Sprint(RatioMinSamples)+" replies; one row in all and one per roster domain of the replying session's thread (the hint's session when it is a local_ thread, else the thread its transcript pairs with)")
	rd.Version, rd.Code = GuardHintsDefinitionVersion, "api/internal/evalreadings/guardhints.go"

	seen, in, err := s.guardHintRows(w)
	if err != nil {
		return nil, err
	}
	var out []Reading
	if len(seen) == 0 {
		out = append(out, finish(Reading{Name: "guard_hints", Unit: "count", Window: w, Definition: hd,
			Note: "no hook had recorded a hint before the window's end"}, false))
	} else {
		by := map[string]int{}
		for _, h := range in {
			by[h.kind]++
		}
		for _, kind := range sortedKeys(seen) {
			r := finish(Reading{Name: "guard_hints", Labels: map[string]string{"hint": kind}, Value: count(by[kind]), Unit: "count", Samples: by[kind], Window: w, Definition: hd}, false)
			measuredZero(&r)
			out = append(out, r)
		}
	}

	if !seen[hintReplyBrief] && !seen[hintReplyNoBrief] {
		return append(out, finish(Reading{Name: "progress_reply_no_brief_ratio", Unit: "ratio", Window: w, Definition: rd,
			Note: "progress-ask-hint.py had recorded no reply before the window's end"}, false)), nil
	}
	threads := map[string]string{}
	if s.transcripts != nil {
		if threads, err = s.transcripts(); err != nil {
			return nil, fmt.Errorf("transcript threads: %w", err)
		}
	}
	type pair struct{ no, all int }
	total := pair{}
	byDomain := map[string]pair{}
	for _, h := range in {
		if h.kind != hintReplyBrief && h.kind != hintReplyNoBrief {
			continue
		}
		// Hooks send the host's session id (local_...), which is the
		// thread itself; a transcript id goes through the pairs.
		thread := threads[h.session]
		if thread == "" && strings.HasPrefix(h.session, "local_") {
			thread = h.session
		}
		dom := s.domain(thread)
		p := byDomain[dom]
		p.all++
		total.all++
		if h.kind == hintReplyNoBrief {
			p.no++
			total.no++
		}
		byDomain[dom] = p
	}
	row := func(labels map[string]string, p pair) Reading {
		return finish(Reading{Name: "progress_reply_no_brief_ratio", Labels: labels, Value: ratio(p.no, p.all), Unit: "ratio",
			Samples: p.all, MinSamples: RatioMinSamples, Window: w, Definition: rd,
			Note: fmt.Sprintf("%d of %d replies named no #brief address", p.no, p.all)}, false)
	}
	out = append(out, row(nil, total))
	for _, dom := range sortedKeys(byDomain) {
		out = append(out, row(map[string]string{"domain": dom}, byDomain[dom]))
	}
	return out, nil
}
