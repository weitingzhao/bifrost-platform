package ledger

import (
	"context"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A verification (kind verification, id <line>/V<n>) is what is checked
// once items are delivered, apart from their delivery (10-cockpit, split of
// delivery and verification, step 2): an item is done when it is delivered;
// whether it did what it was for is its verifications' state. A verification
// counts in no round and in no item total: a line's page lists it under
// verifications, the audit's side reads them all.
const KindVerification = "verification"

// How a verification is checked.
const (
	// HowReading: the readings of the standards it cites, judged After past
	// delivery.
	HowReading = "reading"
	// HowAudit: the audit's conclusion on the verification.
	HowAudit = "audit"
	// HowSelf: the conclusion the owner line writes on the verification (as
	// the audit writes one, audit.conclusion/v1, ref the verification id).
	HowSelf = "self"
)

// defaultVerifier is who checks a verification that names no owner.
const defaultVerifier = "12-audit"

// maxVerifies is the most items verifies or fixed_by may name.
const maxVerifies = 20

// verifyGrace is how long past its due a verification may go with no
// conclusion before it reads overdue.
const verifyGrace = 24 * time.Hour

// Verification check states (CheckView.State).
const (
	CheckWaitingDelivery = "waiting_delivery"
	CheckNotDue          = "not_due"
	CheckVerifying       = "verifying"
	CheckPassed          = "passed"
	CheckShort           = "short"
	CheckOverdue         = "overdue"
)

// checkVerification holds the verification fields to their kind.
func (e Entry) checkVerification() error {
	if e.Kind != KindVerification {
		return nil
	}
	if len(e.Verifies) == 0 || len(e.Verifies) > maxVerifies {
		return eventlog.Invalid("verifies names the items a verification checks, <line>/I<n>, at least one and at most %d", maxVerifies)
	}
	for _, id := range e.Verifies {
		if !itemRE.MatchString(id) {
			return eventlog.Invalid("verifies names items, <line>/I<n>; %q is not one", id)
		}
	}
	switch e.How {
	case HowReading:
		if len(e.Standards) == 0 {
			return eventlog.Invalid("how reading reads the standards the verification cites: name them in standards")
		}
	case HowAudit, HowSelf:
	default:
		return eventlog.Invalid("how is reading, audit or self")
	}
	if e.After != "" {
		if _, ok := verifyAfter(e.After); !ok {
			return eventlog.Invalid("after is <n>h or <n>d past delivery, 1 to 9999, e.g. 1d or 12h")
		}
	}
	if e.Owner != "" && !lineRE.MatchString(e.Owner) {
		return eventlog.Invalid("owner is the seat id that checks it (default %s)", defaultVerifier)
	}
	if len(e.FixedBy) > maxVerifies {
		return eventlog.Invalid("fixed_by names at most %d", maxVerifies)
	}
	for _, id := range e.FixedBy {
		if !itemRE.MatchString(id) {
			return eventlog.Invalid("fixed_by names items, <line>/I<n>; %q is not one", id)
		}
	}
	return nil
}

// verifierOf is who checks a verification.
func verifierOf(e Entry) string {
	if e.Owner != "" {
		return e.Owner
	}
	if e.How == HowSelf {
		return e.Line
	}
	return defaultVerifier
}

// CheckView is a verification's computed state. DeliveredAt is when the last
// of the items it verifies was delivered, Due when it is judged (DeliveredAt
// plus after), ShortOf what falls short, FixedBy the items that make it up,
// FixPlanned false when it is short and names none.
type CheckView struct {
	State       string     `json:"state"`
	Verifier    string     `json:"verifier"`
	DeliveredAt *time.Time `json:"delivered_at,omitempty"`
	Due         *time.Time `json:"due,omitempty"`
	ShortOf     []string   `json:"short_of,omitempty"`
	Waiting     []string   `json:"waiting_on_delivery,omitempty"`
	FixedBy     []string   `json:"fixed_by,omitempty"`
	FixPlanned  bool       `json:"fix_planned"`
}

// checkOf computes a verification's state at now from the deliveries of the
// items it verifies (nil: not read) and its conclusion: verdict for audit and
// self, the standards' readings (sr) for reading.
func checkOf(e Entry, deliveries map[string]*Delivery, verdict string, sr *standardsRead, now time.Time) CheckView {
	cv := CheckView{Verifier: verifierOf(e), FixedBy: e.FixedBy, FixPlanned: len(e.FixedBy) > 0}
	var last time.Time
	for _, id := range e.Verifies {
		d := deliveries[id]
		if d == nil || !d.Delivered || d.DeliveredAt == nil {
			cv.Waiting = append(cv.Waiting, id)
			continue
		}
		if d.DeliveredAt.After(last) {
			last = *d.DeliveredAt
		}
	}
	if len(cv.Waiting) > 0 {
		cv.State = CheckWaitingDelivery
		return cv
	}
	at := last.UTC()
	cv.DeliveredAt = &at
	after, _ := verifyAfter(e.After)
	due := at.Add(after)
	cv.Due = &due
	if now.Before(due) {
		cv.State = CheckNotDue
		return cv
	}
	switch {
	case verdict == auditReached:
		cv.State = CheckPassed
	case verdict == auditPartly || verdict == auditMissed:
		cv.State, cv.ShortOf = CheckShort, []string{"concluded " + verdict}
	case e.How == HowReading && sr != nil && sr.checked > 0 && len(sr.short) == 0:
		cv.State = CheckPassed
	case e.How == HowReading && sr != nil && len(sr.short) > 0 && !allUnknown(sr.short):
		cv.State, cv.ShortOf = CheckShort, sr.short
	case now.After(due.Add(verifyGrace)):
		cv.State = CheckOverdue
	default:
		cv.State = CheckVerifying
	}
	return cv
}

// allUnknown is true when every short reading is one the platform could not
// read: that is no result yet, not a short one.
func allUnknown(short []string) bool {
	for _, s := range short {
		if !strings.Contains(s, " "+StateUnknown+" (") {
			return false
		}
	}
	return true
}

// statusOfCheck maps a check state onto the shared status words.
func statusOfCheck(cv CheckView) State {
	st := State{Evidence: []EvidenceRef{}}
	switch cv.State {
	case CheckPassed:
		st.Status, st.Reason = StateOK, "verified: passed"
	case CheckShort:
		st.Status, st.Reason = StateWarn, "verified: short of "+strings.Join(cv.ShortOf, "; ")
		if !cv.FixPlanned {
			st.Reason += "; fixed_by names no item"
		}
	case CheckOverdue:
		st.Status, st.Reason = StateWarn, fmt.Sprintf("no conclusion by %s, %s past due", cv.Verifier, verifyGrace)
	case CheckWaitingDelivery:
		st.Status, st.Reason = StatePending, "waits on delivery of "+strings.Join(cv.Waiting, ", ")
	case CheckNotDue:
		st.Status, st.Reason = StatePending, "delivered; judged at "+cv.Due.Format(time.RFC3339)
	default:
		st.Status, st.Reason = StatePending, "due; waits on "+cv.Verifier
	}
	st.Check = &cv
	return st
}

// checkState computes a verification's state on a page: the deliveries of
// the items it verifies (states, filled by id as the page computes them;
// an item not yet in it is computed here), its conclusion and, for reading,
// its standards.
func (rt Routes) checkState(ctx context.Context, e Entry, latest map[string]Version, commits []Commit, states map[string]*Delivery, cache map[string]*ReadingView) State {
	for _, id := range e.Verifies {
		if _, ok := states[id]; ok {
			continue
		}
		// An item moved to another line is read where it went (5-approvals/I43).
		to, ok := resolveMoved(id, latest)
		v := latest[to]
		if !ok || v.Kind != KindItem {
			states[id] = nil
			continue
		}
		if d, seen := states[to]; seen {
			states[id] = d
			continue
		}
		st := rt.state(ctx, v.Entry, commits)
		if len(v.DeliveredBy) > 0 && v.Dropped == "" && !v.away() {
			rt.follow(ctx, &st, v.Entry, latest, commits, cache)
		}
		states[id] = st.Delivery
	}
	verdict := ""
	if rt.Evidence.Audit != nil {
		ref := e.ID
		if implicitRE.MatchString(e.ID) { // the audit concluded on the item
			ref = e.Verifies[0]
		}
		if v, ok, _ := rt.Evidence.Audit(ctx, ref); ok {
			verdict = v.Verdict
		}
	}
	var sr *standardsRead
	if e.How == HowReading {
		var shipped *time.Time
		for _, id := range e.Verifies {
			if d := states[id]; d != nil && d.DeliveredAt != nil && (shipped == nil || d.DeliveredAt.After(*shipped)) {
				shipped = d.DeliveredAt
			}
		}
		r := rt.readStandards(ctx, e.Standards, shipped, latest, cache)
		sr = &r
	}
	st := statusOfCheck(checkOf(e, states, verdict, sr, rt.now()))
	// fixed_by names the items where they are now (5-approvals/I43).
	if st.Check != nil && len(st.Check.FixedBy) > 0 {
		fixed := make([]string, len(st.Check.FixedBy))
		for i, id := range st.Check.FixedBy {
			fixed[i] = id
			if to, ok := resolveMoved(id, latest); ok {
				fixed[i] = to
			}
		}
		st.Check.FixedBy = fixed
	}
	if sr != nil {
		st.Evidence = append(st.Evidence, sr.evidence...)
	}
	return st
}

// implicitRE is the id of a verification read from an item, <item>/V.
var implicitRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}/I[1-9][0-9]{0,4}/V$`)

// implicitOf is the verification an item's own word implies, when no
// verification in the ledger verifies it: what it cites (standards bound to a
// reading or dated) and the audit's conclusion on it, judged as a written
// verification is (10-cockpit, step 2: what a line wrote before the kind was
// there reads as one, computed, nothing written). Its id is <item>/V; ok
// false when the item implies none.
func implicitOf(it Entry, latest map[string]Version, audited bool) (Entry, bool) {
	if it.Kind != KindItem || it.Dropped != "" || it.away() || verifiedBy(it.ID, latest) {
		return Entry{}, false
	}
	var read, dated []string
	after := time.Duration(0)
	for _, s := range it.Standards {
		sv, ok := latest[s]
		if !ok || sv.Kind != KindStandard {
			continue
		}
		if d, ok := verifyAfter(sv.VerifyAfter); ok && d > after {
			after = d
		}
		switch {
		case sv.Reading != nil:
			read = append(read, s)
		case sv.ExpectedBy != nil || sv.VerifyAfter != "":
			dated = append(dated, s)
		}
	}
	if len(read) == 0 && len(dated) == 0 && !audited {
		return Entry{}, false
	}
	v := Entry{ID: it.ID + "/V", Line: it.Line, Kind: KindVerification, Title: it.Title, Verifies: []string{it.ID}, How: HowAudit,
		Standards: append(read, dated...)}
	if len(read) > 0 || len(dated) > 0 {
		v.How = HowReading
	}
	if after > 0 {
		v.After = afterWord(after)
	}
	return v, true
}

// afterWord writes a duration back as after says it, in hours.
func afterWord(d time.Duration) string {
	if d%(24*time.Hour) == 0 {
		return fmt.Sprintf("%dd", d/(24*time.Hour))
	}
	return fmt.Sprintf("%dh", d/time.Hour)
}
