package evalreadings

import (
	"fmt"
	"sort"
	"time"
)

// CIAskDefinitionVersion is the version of ci_reply_no_brief_ratio and
// ci_reask_15m.
const CIAskDefinitionVersion = "1"

// The hint kinds progress-ask-hint.py gives after a question about CI.
const (
	hintCIAsked        = "ci-asked"
	hintCIReplyBrief   = "ci-reply-brief"
	hintCIReplyNoBrief = "ci-reply-no-brief"
)

// ciReaskWithin is how soon after a question about CI another one in the
// same session counts as asked again.
const ciReaskWithin = 15 * time.Minute

// ciAskReadings: ci_reply_no_brief_ratio, the share of replies to a question
// about CI that named no #brief address; and ci_reask_15m, the questions
// about CI asked within 15 minutes of the one before in the same session.
// Each is unmeasured until its hints were first recorded, not 0.
func (s ledgerSource) ciAskReadings(w Window) ([]Reading, error) {
	const src = "event ledger guard.hint.recorded (POST /api/v1/bus/guard-hints; infra agent-config/claude/hooks/progress-ask-hint.py judges which prompt asks about CI), counted as guard_hints counts them"
	rd := lineDef(src, hintCIReplyNoBrief+" / ("+hintCIReplyBrief+" + "+hintCIReplyNoBrief+") in the window; too_few under "+fmt.Sprint(RatioMinSamples)+" replies; a session's last reply is not recorded; any #brief address counts, whether or not it is a CI page or was put in front of the Owner")
	qd := lineDef(src, hintCIAsked+" hints in the window at most 15 minutes after the one before in the same session (which may be before the window); samples every "+hintCIAsked+" in the window; an upper bound on asking again: the second question may be about something else in CI")
	for _, d := range []*Definition{&rd, &qd} {
		d.Version, d.Code = CIAskDefinitionVersion, "api/internal/evalreadings/ciasks.go"
	}
	wide := w
	wide.From = w.From.Add(-ciReaskWithin)
	seen, hints, err := s.guardHintRows(wide)
	if err != nil {
		return nil, err
	}
	no, all := 0, 0
	asked := map[string][]time.Time{}
	for _, h := range hints {
		if h.kind == hintCIAsked {
			asked[h.session] = append(asked[h.session], h.at)
		}
		if !in(h.at, w) {
			continue
		}
		switch h.kind {
		case hintCIReplyNoBrief:
			no++
			all++
		case hintCIReplyBrief:
			all++
		}
	}
	const never = "progress-ask-hint.py had recorded none before the window's end"
	reply := Reading{Name: "ci_reply_no_brief_ratio", Unit: "ratio", Window: w, Definition: rd, Note: never}
	if seen[hintCIReplyBrief] || seen[hintCIReplyNoBrief] {
		reply.Value, reply.Samples, reply.MinSamples = ratio(no, all), all, RatioMinSamples
		reply.Note = fmt.Sprintf("%d of %d replies named no #brief address", no, all)
	}
	reask := Reading{Name: "ci_reask_15m", Unit: "count", Window: w, Definition: qd, Note: never}
	if !seen[hintCIAsked] {
		return []Reading{finish(reply, false), finish(reask, false)}, nil
	}
	n, again := 0, 0
	for _, at := range asked {
		sort.Slice(at, func(i, j int) bool { return at[i].Before(at[j]) })
		for i, t := range at {
			if !in(t, w) {
				continue
			}
			n++
			if i > 0 && t.Sub(at[i-1]) <= ciReaskWithin {
				again++
			}
		}
	}
	reask.Value, reask.Samples = count(again), n
	reask.Note = fmt.Sprintf("%d of %d questions about CI", again, n)
	r := finish(reask, false)
	measuredZero(&r)
	return []Reading{finish(reply, false), r}, nil
}
