package ledger

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"
)

// What measures an item's landing, as ItemView.MeasuredBy and
// Rollup.MeasuredBy say it.
const (
	MeasuredByReading = "reading"
	MeasuredByItems   = "items"
	MeasuredByCommits = "commits"
	MeasuredBySelf    = "self"
	MeasuredByNone    = "none"
)

// measuredBy says what measures an item's landing: a standard it cites that
// is bound to a reading first, then the items that deliver it, then its
// commits, then its own measure text.
func measuredBy(e Entry, latest map[string]Version) string {
	for _, s := range e.Standards {
		if st, ok := latest[s]; ok && st.Kind == KindStandard && st.Reading != nil {
			return MeasuredByReading
		}
	}
	switch {
	case len(e.DeliveredBy) > 0:
		return MeasuredByItems
	case len(e.Work) > 0 || len(e.Commits) > 0:
		return MeasuredByCommits
	case strings.TrimSpace(e.Measure) != "":
		return MeasuredBySelf
	}
	return MeasuredByNone
}

// gate keeps an item whose commits are all live pending while a standard it
// cites is bound to a reading that does not meet its target now: landing is
// measured by the reading, not by the commits reaching PROD. Such an item has
// shipped and is being verified (Stage shipped_verifying), unless a standard
// whose reading falls short has an expected_by that has passed: then it reads
// warn, back among the items to act on. Readings are read once a page (cache,
// by standard id). Each such reading joins the item's evidence.
func (rt Routes) gate(ctx context.Context, st *State, standards []string, latest map[string]Version, cache map[string]*ReadingView) {
	sr := rt.readStandards(ctx, standards, st.ShippedAt, latest, cache)
	st.Evidence = append(st.Evidence, sr.evidence...)
	if len(sr.short) == 0 {
		return
	}
	st.VerifyDue = sr.due
	if len(sr.late) > 0 {
		st.Status, st.Stage = StateWarn, StageVerifyOverdue
		st.Reason += "; shipped, and the reading is still short past its date: " + strings.Join(sr.short, ", ") + "; " + strings.Join(sr.late, ", ")
		return
	}
	st.Status, st.Stage = StatePending, StageShippedVerifying
	st.Reason += "; shipped, verifying: landing waits on the reading of " + strings.Join(sr.short, ", ")
}

// standardsRead is what the standards an item cites read now: checked counts
// those that are bound to a reading or dated, short says which fall short,
// late which of those are past their date, due the earliest date of a short
// one, evidence one entry per checked standard.
type standardsRead struct {
	checked  int
	short    []string
	late     []string
	due      *time.Time
	evidence []EvidenceRef
}

// readStandards reads the standards an item cites, shipped at shippedAt (nil
// when not all its commits are live): a standard with no reading counts only
// when its line dated it (expected_by or verify_after), and then the audit's
// conclusion on it stands for the reading (m_01M94XJDZMXVD7YG69WJF54CN1, gap
// 1). Readings are read once a page (cache, by standard id).
func (rt Routes) readStandards(ctx context.Context, standards []string, shippedAt *time.Time, latest map[string]Version, cache map[string]*ReadingView) standardsRead {
	var out standardsRead
	now := rt.now()
	for _, s := range standards {
		sv, ok := latest[s]
		if !ok || sv.Kind != KindStandard {
			continue
		}
		dated := sv.ExpectedBy != nil || sv.VerifyAfter != ""
		if sv.Reading == nil && !dated {
			continue
		}
		rv, seen := cache[s]
		if !seen {
			if sv.Reading != nil {
				rv = rt.reading(ctx, sv.Reading)
			} else {
				rv = rt.byAudit(ctx, s)
			}
			cache[s] = rv
		}
		out.checked++
		kind := "reading"
		if sv.Reading == nil {
			kind = "audit"
		}
		out.evidence = append(out.evidence, EvidenceRef{Kind: kind, Ref: s, Note: rv.Status + ": " + rv.Reason})
		if rv.Status == StateOK {
			continue
		}
		out.short = append(out.short, fmt.Sprintf("%s %s (%s)", s, rv.Status, rv.Reason))
		var by *time.Time
		word := "expected by"
		if d, ok := verifyAfter(sv.VerifyAfter); ok && shippedAt != nil {
			t := shippedAt.Add(d)
			by, word = &t, "due "+sv.VerifyAfter+" after shipping, at"
		} else if sv.ExpectedBy != nil {
			by = sv.ExpectedBy
		}
		if by != nil {
			if out.due == nil || by.Before(*out.due) {
				t := by.UTC()
				out.due = &t
			}
			if now.After(*by) {
				out.late = append(out.late, fmt.Sprintf("%s %s %s", s, word, by.UTC().Format(time.RFC3339)))
			}
		}
	}
	return out
}

// verify sets an item's Verification from the standards it cites and the
// audit's conclusion on the item, apart from its delivery: it does not move
// the item's delivery, and its delivery moves it only from waiting_delivery
// (m_01M96HPAW6WDC5NQF9M3ZWVPHP). The audit's conclusion is the evidence of
// kind audit whose ref is not a standard.
func (rt Routes) verify(ctx context.Context, st *State, standards []string, latest map[string]Version, cache map[string]*ReadingView) {
	if st.Delivery == nil {
		return
	}
	verdict := ""
	for _, ev := range st.Evidence {
		if ev.Kind == "audit" && !standardRE.MatchString(ev.Ref) {
			verdict = ev.Note
			break
		}
	}
	sr := rt.readStandards(ctx, standards, st.Delivery.DeliveredAt, latest, cache)
	v := &Verification{State: VerifyNone, ShortOf: sr.short}
	switch {
	case sr.checked == 0 && verdict == "":
	case !st.Delivery.Delivered:
		v.State, v.ShortOf = VerifyWaitingDelivery, nil
	case verdict == auditReached:
		v.State = VerifyAccepted
	case verdict == auditPartly || verdict == auditMissed:
		v.State, v.ShortOf = VerifyShort, append([]string{"the audit concluded " + verdict}, sr.short...)
	case len(sr.late) > 0:
		v.State, v.VerifyDue = VerifyOverdue, sr.due
	case len(sr.short) > 0:
		v.State, v.VerifyDue = VerifyVerifying, sr.due
	default:
		v.State = VerifyMet
	}
	st.Verification = v
}

// byAudit reads a standard with no reading as the audit concluded on it:
// 达到 ok, 部分 or 没达到 warn, nothing yet unknown.
func (rt Routes) byAudit(ctx context.Context, id string) *ReadingView {
	var v Verdict
	audited := false
	if rt.Evidence.Audit != nil {
		v, audited, _ = rt.Evidence.Audit(ctx, id)
	}
	status, reason := standardByAudit(v, audited)
	return &ReadingView{Status: status, Reason: reason}
}

// sharedWork are the item's Work ids that another open item of the same line
// also names: every commit carrying such an id counts for both items.
func sharedWork(e Entry, others map[string]Version) []string {
	var out []string
	for _, w := range e.Work {
		for id, o := range others {
			if id == e.ID || o.Line != e.Line || o.Kind != KindItem || o.Dropped != "" || o.away() {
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

// follow reads an item that other items deliver (delivered_by): each
// delivering item's state, its commits and its readings are read as its own,
// one level deep (a delivering item's own delivered_by is not followed). The
// item's own commits or wait, when it has any, count as one more part. Any
// part fail reads fail, any warn warn, all ok ok, else pending.
func (rt Routes) follow(ctx context.Context, st *State, e Entry, latest map[string]Version, commits []Commit, cache map[string]*ReadingView) {
	var parts []string
	var prog *Progress
	addProg := func(p *Progress) {
		if p == nil {
			return
		}
		if prog == nil {
			prog = &Progress{Unit: UnitCommitsOnProd}
		}
		prog.Done += p.Done
		prog.Total += p.Total
	}
	if st.Status != StateUnknown {
		parts = append(parts, st.Status)
		addProg(st.Progress)
	}
	counts := map[string]int{}
	// verifying: every part that is not ok is shipped and verifying.
	verifying := st.Status == StateOK || st.Status == StateUnknown || st.Stage == StageShippedVerifying
	// The parent shipped when every part did, at the latest of them; it is
	// due at the earliest of its parts' dues.
	allShipped, shippedAt, verifyDue := st.Status == StateUnknown || st.ShippedAt != nil, st.ShippedAt, st.VerifyDue
	// Delivery follows the parts' deliveries, not their states: a part that
	// waits only on a reading is delivered (m_01M96HY30MMF6F4C7SN055KXQ9). The
	// item's own commits are a part when it names any.
	own := len(e.Work) > 0 || len(e.Commits) > 0
	delivered, deliveredAt := true, (*time.Time)(nil)
	// A part not read leaves the item not read, not undelivered.
	unread := own && st.Unread
	var undelivered []string
	if own && st.Delivery != nil {
		if !st.Delivery.Delivered {
			delivered = false
			undelivered = append(undelivered, "its own commits: "+st.Delivery.Why)
		} else {
			deliveredAt = st.Delivery.DeliveredAt
		}
	}
	parted := own
	for _, ref := range e.DeliveredBy {
		// An item moved to another line is read where it went (5-approvals/I43).
		to, ok := resolveMoved(ref, latest)
		v := latest[to]
		if !ok || v.Kind != KindItem {
			parts = append(parts, StateUnknown)
			counts["missing"]++
			parted, delivered = true, false
			undelivered = append(undelivered, ref+" (no such item)")
			st.Evidence = append(st.Evidence, EvidenceRef{Kind: "item", Ref: ref, Note: "no such item"})
			continue
		}
		if v.Dropped != "" {
			st.Evidence = append(st.Evidence, EvidenceRef{Kind: "item", Ref: ref, At: v.At, Note: "dropped: " + v.Dropped})
			continue
		}
		s := rt.state(ctx, v.Entry, commits)
		if s.Status == StateOK && !v.away() {
			rt.gate(ctx, &s, v.Standards, latest, cache)
		}
		parted = true
		unread = unread || s.Unread
		switch {
		case s.Delivery == nil || !s.Delivery.Delivered:
			delivered = false
			undelivered = append(undelivered, ref)
		case deliveredAt == nil || s.Delivery.DeliveredAt != nil && s.Delivery.DeliveredAt.After(*deliveredAt):
			deliveredAt = s.Delivery.DeliveredAt
		}
		parts = append(parts, s.Status)
		counts[s.Status]++
		if s.Status != StateOK && s.Stage != StageShippedVerifying {
			verifying = false
		}
		if s.ShippedAt == nil {
			allShipped = false
		} else if shippedAt == nil || s.ShippedAt.After(*shippedAt) {
			shippedAt = s.ShippedAt
		}
		if s.VerifyDue != nil && (verifyDue == nil || s.VerifyDue.Before(*verifyDue)) {
			verifyDue = s.VerifyDue
		}
		addProg(s.Progress)
		st.Evidence = append(st.Evidence, EvidenceRef{Kind: "item", Ref: ref, At: v.At, Note: s.Status + ": " + s.Reason})
	}
	switch {
	case !parted:
		st.Delivery = &Delivery{Why: "every item that delivers it was dropped"}
	case !delivered:
		st.Delivery = &Delivery{Why: "not delivered yet: " + strings.Join(undelivered, "; ")}
	case e.More:
		st.Delivery = &Delivery{Why: "every part delivered; more to come (more)"}
	default:
		st.Delivery = &Delivery{Delivered: true, DeliveredAt: deliveredAt}
	}
	if st.Delivery != nil && !st.Delivery.Delivered && unread {
		st.Unread = true
	}
	if len(parts) == 0 {
		st.Status, st.Reason = StateUnknown, "unmeasured: every item that delivers it was dropped"
		return
	}
	st.Progress = prog
	switch {
	case slices.Contains(parts, StateFail):
		st.Status = StateFail
	case slices.Contains(parts, StateWarn):
		st.Status = StateWarn
	case !slices.ContainsFunc(parts, func(p string) bool { return p != StateOK }):
		st.Status = StateOK
	default:
		st.Status = StatePending
	}
	st.Stage, st.ShippedAt, st.VerifyDue = "", nil, nil
	if allShipped {
		st.ShippedAt = shippedAt
	}
	if st.Status == StatePending && verifying {
		st.Stage, st.VerifyDue = StageShippedVerifying, verifyDue
	}
	keys := make([]string, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	var sum []string
	for _, k := range keys {
		sum = append(sum, fmt.Sprintf("%d %s", counts[k], k))
	}
	st.Reason = fmt.Sprintf("delivered by %d items: %s", len(e.DeliveredBy), strings.Join(sum, ", "))
}
