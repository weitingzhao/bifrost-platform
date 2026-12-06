package ledger

import (
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A round is a stretch of a line's work with a scope and a start and end
// (kind round, R<n>). Items say which round they are in now (Entry.Round);
// everything else here is computed on read: a round's state from its times,
// each item's stays in rounds and how it left each from the item's versions,
// and the candidates for the next round from the items no round holds yet.
// The plan page draws its timeline from these (10-cockpit, 5-approvals/I12).

// The states of a round.
const (
	RoundPast      = "past"
	RoundCurrent   = "current"
	RoundScheduled = "scheduled"
)

// The ways an item leaves a round.
const (
	OutcomeDone    = "done"
	OutcomeCarried = "carried"
	OutcomeDropped = "dropped"
	// OutcomeOpen is an item still in a round that ended without it done.
	OutcomeOpen = "open"
	// OutcomeLeft is an item whose round was taken away without a new one.
	OutcomeLeft = "left"
	// OutcomeInRound is an item still in a round that goes on.
	OutcomeInRound = "in_round"
	// OutcomeUnread is an item still in a round that ended whose state was
	// not read on this page (State.Unread): neither done nor left open.
	OutcomeUnread = "unread"
)

var (
	roundRE = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62})/R[1-9][0-9]{0,4}$`)
	goalRE  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}/G[1-9][0-9]{0,4}$`)
)

// checkRound holds the round fields to the kinds they belong to.
func (e Entry) checkRound() error {
	if e.Kind != KindRound && (len(e.Goals) > 0 || len(e.Includes) > 0 || e.PlannedStart != nil || e.Started != nil || e.Ended != nil || e.DecidedBy != "") {
		return eventlog.Invalid("goals, includes, planned_start, started, ended and decided_by belong to a round")
	}
	if e.Kind != KindRound && e.ExpectedClose != nil {
		return eventlog.Invalid("expected_close belongs to a round")
	}
	if e.Kind != KindStandard && (e.ExpectedBy != nil || e.DeferredTo != "") {
		return eventlog.Invalid("expected_by and deferred_to belong to a standard")
	}
	if e.DeferredTo != "" && !roundRE.MatchString(e.DeferredTo) {
		return eventlog.Invalid("deferred_to names a round, <line>/R<n>")
	}
	if e.VerifyAfter != "" {
		if e.Kind != KindStandard {
			return eventlog.Invalid("verify_after belongs to a standard")
		}
		if _, ok := verifyAfter(e.VerifyAfter); !ok {
			return eventlog.Invalid("verify_after is <n>h or <n>d, 1 to 9999, e.g. 1d or 12h")
		}
	}
	if e.Round != "" {
		m := roundRE.FindStringSubmatch(e.Round)
		if e.Kind != KindItem || m == nil || m[1] != e.Line {
			return eventlog.Invalid("round belongs to an item and names a round of its own line, %s/R<n>", e.Line)
		}
	}
	if e.Kind != KindRound {
		return nil
	}
	if e.Ended != nil && (e.Started == nil || e.Ended.Before(*e.Started)) {
		return eventlog.Invalid("a round that ended has started, at or before it ended")
	}
	if len(e.DecidedBy) > 300 {
		return eventlog.Invalid("decided_by is up to 300 bytes")
	}
	for _, g := range e.Goals {
		if !goalRE.MatchString(g) {
			return eventlog.Invalid("goal %q is <line>/G<n>", g)
		}
	}
	if e.Parent != "" && (!goalRE.MatchString(e.Parent) || len(e.Goals) > 1 || len(e.Goals) == 1 && e.Goals[0] != e.Parent) {
		return eventlog.Invalid("a round's parent is the one goal it serves, <line>/G<n>; its goals are then empty or that goal")
	}
	for _, it := range e.Includes {
		if !itemRE.MatchString(it) || strings.HasPrefix(it, e.Line+"/") {
			return eventlog.Invalid("includes names other lines' items, <line>/I<n>: an item of %s says its round itself", e.Line)
		}
	}
	return nil
}

// roundFits refuses what the stored ledger makes wrong: an item naming a
// round its line does not have, an item in a goal's round under another
// goal, and a second current round of a line (of a goal, for a round with
// a parent).
func roundFits(e Entry, latest map[string]Version) error {
	if e.Round != "" {
		r, ok := latest[e.Round]
		if !ok || r.Kind != KindRound {
			return eventlog.Invalid("round %s is not a round of %s: write it first", e.Round, e.Line)
		}
		if r.Parent != "" && e.Parent != r.Parent && e.Dropped == "" && e.HandedTo == nil {
			return eventlog.Invalid("round %s serves goal %s: an item in it has parent %s (it has %s)", e.Round, r.Parent, r.Parent, orNone(e.Parent))
		}
	}
	if e.Kind != KindRound || roundState(e, time.Now()) != RoundCurrent {
		return nil
	}
	for id, v := range latest {
		if id != e.ID && v.Line == e.Line && v.Kind == KindRound && v.Parent == e.Parent && roundState(v.Entry, time.Now()) == RoundCurrent {
			of := e.Line
			if e.Parent != "" {
				of = "goal " + e.Parent
			}
			return eventlog.Invalid("%s is the current round of %s: end it before starting %s", id, of, e.ID)
		}
	}
	return nil
}

// refsFit refuses an entry naming ids that hold no entry of the kind named:
// the parent of an item or a standard is a goal, and a round's goals,
// standards and includes are goals, standards and items. A dropped or
// handed-over item is let through, so a line can close what it cannot fix.
func refsFit(e Entry, latest map[string]Version) error {
	is := func(id, kind string) bool { v, ok := latest[id]; return ok && v.Kind == kind }
	if e.Kind == KindItem && (e.Dropped != "" || e.HandedTo != nil) {
		return nil
	}
	if (e.Kind == KindItem || e.Kind == KindStandard || e.Kind == KindRound) && e.Parent != "" && !is(e.Parent, KindGoal) {
		return eventlog.Invalid("parent %s is not a goal in the ledger: write the goal first", e.Parent)
	}
	if e.Kind == KindVerification {
		for _, id := range append(append([]string{}, e.Verifies...), e.FixedBy...) {
			if !is(id, KindItem) {
				return eventlog.Invalid("%s is not an item in the ledger: a verification verifies and is fixed by items", id)
			}
		}
		for _, id := range e.Standards {
			if !is(id, KindStandard) {
				return eventlog.Invalid("standard %s is not in the ledger", id)
			}
		}
	}
	if e.Kind == KindStandard && e.DeferredTo != "" && !is(e.DeferredTo, KindRound) {
		return eventlog.Invalid("deferred_to %s is not a round in the ledger: write the round first", e.DeferredTo)
	}
	if e.Kind != KindRound {
		return nil
	}
	var bad []string
	for _, g := range e.Goals {
		if !is(g, KindGoal) {
			bad = append(bad, g+" (goal)")
		}
	}
	for _, s := range e.Standards {
		if !is(s, KindStandard) {
			bad = append(bad, s+" (standard)")
		}
	}
	for _, it := range e.Includes {
		if !is(it, KindItem) {
			bad = append(bad, it+" (item)")
		}
	}
	if len(bad) > 0 {
		return eventlog.Invalid("%s names what the ledger does not hold: %s", e.ID, strings.Join(bad, ", "))
	}
	return nil
}

// roundState is past once ended, current once started, scheduled before.
func roundState(e Entry, now time.Time) string {
	switch {
	case e.Ended != nil:
		return RoundPast
	case e.Started != nil && !e.Started.After(now):
		return RoundCurrent
	}
	return RoundScheduled
}

// RoundView is a round of a line with what is computed of it.
type RoundView struct {
	ID        string   `json:"id"`
	Title     string   `json:"title"`
	Text      string   `json:"text,omitempty"`
	Goals     []string `json:"goals"`
	Standards []string `json:"standards"`
	// Parent is the goal a round serves alone, when it names one.
	Parent string `json:"parent,omitempty"`
	// Included are the other lines' items the round takes in, each with
	// its state read from its own line; they count in Rollup.
	Included     []IncludedItem `json:"included"`
	PlannedStart *time.Time     `json:"planned_start,omitempty"`
	Started      *time.Time     `json:"started,omitempty"`
	Ended        *time.Time     `json:"ended,omitempty"`
	DecidedBy    string         `json:"decided_by,omitempty"`
	// ExpectedClose is when the line expects to close the round, its own
	// word; ExpectedCloseSaid is who wrote it and when.
	ExpectedClose     *time.Time `json:"expected_close,omitempty"`
	ExpectedCloseSaid *Said      `json:"expected_close_said,omitempty"`
	Refs              []string   `json:"refs"`
	Version           int        `json:"version"`
	ChangedAt         time.Time  `json:"changed_at"`
	// Archived is why the line put the round away, ArchivedSaid who did and
	// when; a line's page leaves it out by default.
	Archived     string `json:"archived,omitempty"`
	ArchivedSaid *Said  `json:"archived_said,omitempty"`
	// State is past, current or scheduled.
	State string `json:"state"`
	// Items are the items whose stays include this round.
	Items []string `json:"items"`
	// Outcomes counts the stays by how they left the round (done,
	// carried, dropped, left, open) or in_round for those still in a
	// round that has not ended.
	Outcomes map[string]int `json:"outcomes"`
	// CarriedTo counts the items carried out of this round by the round
	// they went to.
	CarriedTo map[string]int `json:"carried_to"`
	// Rollup sums the items in the round now, by the line's rule.
	Rollup *Rollup `json:"rollup"`
	// ReadyToClose says every item in the round is delivered (Rollup's
	// items_delivered equals its items_total, at least one): the round's
	// standards are what is watched after it closes and do not hold it
	// (m_01M96HPAW6WDC5NQF9M3ZWVPHP).
	ReadyToClose bool `json:"ready_to_close"`
	// Implicit marks the default round of a goal no round serves: it is
	// computed, never written, and goes away once the line writes the
	// goal's first round (10-cockpit/I25).
	Implicit bool `json:"implicit,omitempty"`
	// StandardStates is each standard the round names, in order, with
	// whether it is met now: ok or warn from the reading it is bound to,
	// unknown with the reason when it names no reading or is not a standard.
	StandardStates []RoundStandard `json:"standard_states"`
}

// IncludedItem is another line's item a round takes in, as it reads there.
type IncludedItem struct {
	ID     string `json:"id"`
	Line   string `json:"line"`
	Title  string `json:"title,omitempty"`
	Status string `json:"status"`
	Reason string `json:"reason"`
	Stage  string `json:"stage,omitempty"`
	// Delivery and Verification as the item's own line reads them.
	Delivery     *Delivery     `json:"delivery,omitempty"`
	Verification *Verification `json:"verification,omitempty"`
}

// RoundStandard is one standard a round names and its state now.
type RoundStandard struct {
	ID     string   `json:"id"`
	Title  string   `json:"title,omitempty"`
	Status string   `json:"status"`
	Reason string   `json:"reason"`
	Value  *float64 `json:"value,omitempty"`
	Target *float64 `json:"target,omitempty"`
	// Audited is the audit's conclusion a standard with no reading reads
	// from (a one-off acceptance): its verdict, when and its artifact.
	Audited *AuditedView `json:"audited,omitempty"`
	// ExpectedBy is when the standard's line expects it met, its own word,
	// with who wrote it and when; DeferredTo is the round it was put off
	// to, given only in the rounds other than that one.
	ExpectedBy     *time.Time `json:"expected_by,omitempty"`
	ExpectedBySaid *Said      `json:"expected_by_said,omitempty"`
	DeferredTo     string     `json:"deferred_to,omitempty"`
	// Items are the round's items that cite the standard (its own items in
	// it now and the other lines' items it includes), each with its state;
	// OpenItems counts those not done. A standard that reads ok while
	// items citing it are open stays ok: the standard is judged by its
	// reading or the audit, the items by their own evidence, and neither
	// closes the other (10-cockpit/I24, S10 with I17).
	Items     []StandardItem `json:"items"`
	OpenItems int            `json:"open_items"`
}

// StandardItem is an item that cites a round's standard, as it reads now.
type StandardItem struct {
	ID     string `json:"id"`
	Line   string `json:"line,omitempty"`
	Title  string `json:"title,omitempty"`
	Status string `json:"status"`
	Open   bool   `json:"open"`
}

// Said is who wrote a field's current value and when it first said it
// (the oldest version of the run of versions that keep it).
type Said struct {
	By string    `json:"by"`
	At time.Time `json:"at"`
}

// saidOf finds when the newest version's value of a field was first
// written: walking back from the newest version while key stays the same.
// Nil when the newest version has no value.
func saidOf(vs []Version, key func(Entry) string) *Said {
	if len(vs) == 0 || key(vs[len(vs)-1].Entry) == "" {
		return nil
	}
	now, i := key(vs[len(vs)-1].Entry), len(vs)-1
	for i > 0 && key(vs[i-1].Entry) == now {
		i--
	}
	return &Said{By: vs[i].By, At: vs[i].At}
}

// waitKey is an entry's wait as one comparable string, "" without one.
func waitKey(e Entry) string {
	if e.Wait == nil {
		return ""
	}
	w := e.Wait
	return fmt.Sprintf("%s\x00%s\x00%d\x00%s", w.What, w.Since.UTC().Format(time.RFC3339), w.MaxMinutes, w.EscalateTo)
}

func timeKey(t *time.Time) string {
	if t == nil {
		return ""
	}
	return t.UTC().Format(time.RFC3339)
}

// AuditedView is the audit's newest conclusion on a standard.
type AuditedView struct {
	Verdict string    `json:"verdict"`
	At      time.Time `json:"at"`
	Ref     string    `json:"ref,omitempty"`
}

// standardByAudit is the state of a standard that names no reading, from
// the audit's newest conclusion on it: 达到 is met, 部分 or 没达到 is warn,
// none is unmeasured. A one-off acceptance has no reading to bind; the line
// that did the work does not mark its own standard met, the audit does
// (10-cockpit/R2 12-05: S9 and S10 were accepted once and read unmeasured).
func standardByAudit(st *RoundStandard, v Verdict, audited bool) {
	if !audited {
		st.Status, st.Reason = StateUnknown, "unmeasured: the standard names no reading and the audit has concluded nothing on it"
		return
	}
	st.Audited = &AuditedView{Verdict: v.Verdict, At: v.At, Ref: v.Ref}
	switch v.Verdict {
	case auditReached:
		st.Status, st.Reason = StateOK, "the audit concluded 达到 on "+v.At.Format("2006-01-02")
	case auditPartly, auditMissed:
		st.Status, st.Reason = StateWarn, "the audit concluded "+v.Verdict+" on "+v.At.Format("2006-01-02")
	default:
		st.Status, st.Reason = StateUnknown, "the audit's conclusion reads "+v.Verdict
	}
}

// roundStandards fills each round's StandardStates from the standards it
// names (any line's), reading each bound reading once through read; a
// standard with no reading reads the audit's conclusion on it through audit.
// all gives the versions of the line's standards (for who said a date),
// status the state of each of the line's items.
func roundStandards(rs []RoundView, latest map[string]Version, all map[string][]Version, status map[string]string, read func(id string, ref *ReadingRef) *ReadingView, audit func(id string) (Verdict, bool)) {
	for i := range rs {
		states := []RoundStandard{}
		for _, id := range rs[i].Standards {
			sv, ok := latest[id]
			switch {
			case !ok || sv.Kind != KindStandard:
				states = append(states, RoundStandard{ID: id, Status: StateUnknown, Reason: "not a standard in the ledger"})
			case sv.Reading == nil:
				st := RoundStandard{ID: id, Title: sv.Title}
				v, ok := audit(id)
				standardByAudit(&st, v, ok)
				states = append(states, st)
			default:
				rv := read(id, sv.Reading)
				t := sv.Reading.Target
				states = append(states, RoundStandard{ID: id, Title: sv.Title, Status: rv.Status, Reason: rv.Reason, Value: rv.Value, Target: &t})
			}
			st := &states[len(states)-1]
			st.Items = citing(rs[i], id, latest, status)
			for _, it := range st.Items {
				if it.Open {
					st.OpenItems++
				}
			}
			if !ok || sv.Kind != KindStandard {
				continue
			}
			if sv.ExpectedBy != nil {
				st.ExpectedBy = sv.ExpectedBy
				st.ExpectedBySaid = saidOf(all[id], func(e Entry) string { return timeKey(e.ExpectedBy) })
			}
			if sv.DeferredTo != rs[i].ID {
				st.DeferredTo = sv.DeferredTo
			}
		}
		rs[i].StandardStates = states
	}
}

// citing lists the items in round r now (its own line's items whose round
// is r, or every item of an implicit round, and the other lines' items it
// includes) that cite standard id.
func citing(r RoundView, id string, latest map[string]Version, status map[string]string) []StandardItem {
	out := []StandardItem{}
	for _, it := range r.Items {
		v, ok := latest[it]
		if !ok || !r.Implicit && v.Round != r.ID || !slices.Contains(v.Standards, id) {
			continue
		}
		st := status[it]
		out = append(out, StandardItem{ID: it, Title: v.Title, Status: st, Open: openItem(v, st)})
	}
	for _, in := range r.Included {
		v, ok := latest[in.ID]
		if !ok || !slices.Contains(v.Standards, id) {
			continue
		}
		out = append(out, StandardItem{ID: in.ID, Line: in.Line, Title: in.Title, Status: in.Status, Open: openItem(v, in.Status)})
	}
	return out
}

// openItem is an item not done: not ok, not dropped, decided or handed out.
func openItem(v Version, status string) bool {
	return status != StateOK && v.Dropped == "" && v.HandedTo == nil && v.Kind == KindItem
}

// RoundStay is one stay of an item in a round, read from its versions.
type RoundStay struct {
	Round    string     `json:"round"`
	JoinedAt time.Time  `json:"joined_at"`
	LeftAt   *time.Time `json:"left_at,omitempty"`
	// Outcome is how the item left (done, carried, dropped, left) or, for
	// the round it is in, done when it reads ok, dropped when dropped, open
	// when the round ended without it, and in_round while the round goes on.
	Outcome string `json:"outcome,omitempty"`
	To      string `json:"to,omitempty"`
	Why     string `json:"why,omitempty"`
	By      string `json:"by,omitempty"`
}

// VerifyingView is a shipped item of the line whose landing waits on a
// reading, listed by when it is due.
type VerifyingView struct {
	ID        string     `json:"id"`
	Title     string     `json:"title"`
	Round     string     `json:"round,omitempty"`
	ShippedAt *time.Time `json:"shipped_at"`
	VerifyDue *time.Time `json:"verify_due"`
	Reason    string     `json:"reason"`
}

// verifyingOf lists a line's shipped_verifying items by verify_due, those
// with none last, then by id.
func verifyingOf(items []ItemView, latest map[string]Version) []VerifyingView {
	out := []VerifyingView{}
	for _, iv := range items {
		if iv.Kind != KindItem || iv.Line != "" || iv.Stage != StageShippedVerifying {
			continue
		}
		out = append(out, VerifyingView{ID: iv.ID, Title: iv.Title, Round: latest[iv.ID].Round, ShippedAt: iv.ShippedAt, VerifyDue: iv.VerifyDue, Reason: iv.Reason})
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].VerifyDue, out[j].VerifyDue
		switch {
		case a != nil && b != nil && !a.Equal(*b):
			return a.Before(*b)
		case (a == nil) != (b == nil):
			return a != nil
		}
		return idLess(out[i].ID, out[j].ID)
	})
	return out
}

// CandidateView is an open item of a line that has rounds but names none,
// under a goal some round lists (any goal when no round lists one): a
// candidate for the next round. Work under a goal no round covers is the
// line's standing work, not a candidate.
type CandidateView struct {
	ID      string    `json:"id"`
	Title   string    `json:"title"`
	AddedAt time.Time `json:"added_at"`
	Status  string    `json:"status"`
}

// stays reads an item's stays in rounds from its versions, oldest first;
// status is the item's computed state now and ended the ended time of each
// round.
func stays(vs []Version, st State, ended map[string]*time.Time) []RoundStay {
	var out []RoundStay
	cur := -1
	for _, v := range vs {
		if cur >= 0 && out[cur].Outcome == OutcomeDropped {
			break
		}
		if cur >= 0 && v.Round != out[cur].Round {
			at := v.At
			out[cur].LeftAt = &at
			if v.Round != "" {
				out[cur].Outcome, out[cur].To = OutcomeCarried, v.Round
			} else {
				out[cur].Outcome = OutcomeLeft
			}
			cur = -1
		}
		if cur < 0 && v.Round != "" {
			out = append(out, RoundStay{Round: v.Round, JoinedAt: v.At})
			cur = len(out) - 1
		}
		if cur >= 0 && v.Dropped != "" {
			at := v.At
			out[cur].LeftAt, out[cur].Outcome, out[cur].Why, out[cur].By = &at, OutcomeDropped, v.Dropped, v.By
		}
	}
	if cur >= 0 && out[cur].Outcome == "" {
		switch {
		case st.Status == StateOK:
			out[cur].Outcome = OutcomeDone
		case st.Unread && ended[out[cur].Round] != nil:
			out[cur].Outcome = OutcomeUnread
		case ended[out[cur].Round] != nil:
			out[cur].Outcome = OutcomeOpen
		default:
			out[cur].Outcome = OutcomeInRound
		}
	}
	return out
}

// roundEnds maps each round of a line to its end (nil while not ended).
func roundEnds(line string, latest map[string]Version) map[string]*time.Time {
	out := map[string]*time.Time{}
	for id, v := range latest {
		if v.Line == line && v.Kind == KindRound {
			out[id] = v.Ended
		}
	}
	return out
}

// rounds computes a line's rounds and its candidates from the item views
// already computed on its page (their Rounds read by stays). A line with no
// round and no goal answers nothing. A goal no round serves reads as one
// implicit round (<goal>/R0) holding the items under it that name no round.
func rounds(line string, latest map[string]Version, items []ItemView, now time.Time) ([]RoundView, []CandidateView) {
	var out []RoundView
	at := map[string]int{}
	for id, v := range latest {
		if v.Line != line || v.Kind != KindRound {
			continue
		}
		out = append(out, RoundView{ID: id, Title: v.Title, Text: v.Text, Goals: nonNil(v.Goals), Standards: nonNil(v.Standards), Archived: v.Archived,
			Parent: v.Parent, Included: []IncludedItem{}, PlannedStart: v.PlannedStart, Started: v.Started, Ended: v.Ended, DecidedBy: v.DecidedBy, Refs: nonNil(v.Refs),
			Version: v.Version, ExpectedClose: v.ExpectedClose, ChangedAt: v.At, State: roundState(v.Entry, now), Items: []string{},
			Outcomes: map[string]int{}, CarriedTo: map[string]int{}, Rollup: newRollup()})
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	covered, served := map[string]bool{}, map[string]bool{}
	for i, r := range out {
		at[r.ID] = i
		for _, g := range r.Goals {
			covered[g], served[g] = true, true
		}
		if r.Parent != "" {
			served[r.Parent] = true
		}
	}
	real := len(out)
	implicitOf := map[string]int{}
	for _, g := range implicitGoals(line, latest, served) {
		implicitOf[g.ID] = len(out)
		out = append(out, RoundView{ID: g.ID + "/R0", Title: g.Title, Goals: []string{g.ID}, Standards: goalStandards(g.ID, latest),
			Parent: g.ID, Included: []IncludedItem{}, Refs: []string{}, Version: g.Version, ChangedAt: g.At, State: RoundCurrent,
			Items: []string{}, Outcomes: map[string]int{}, CarriedTo: map[string]int{}, Rollup: newRollup(), Implicit: true})
	}
	if len(out) == 0 {
		return nil, nil
	}
	candidates := []CandidateView{}
	for _, iv := range items {
		if iv.Kind != KindItem || iv.Line != "" {
			continue
		}
		for _, s := range iv.Rounds {
			i, ok := at[s.Round]
			if !ok {
				continue
			}
			if !slices.Contains(out[i].Items, iv.ID) {
				out[i].Items = append(out[i].Items, iv.ID)
			}
			out[i].Outcomes[s.Outcome]++
			if s.Outcome == OutcomeCarried {
				out[i].CarriedTo[s.To]++
			}
		}
		v := latest[iv.ID]
		// A shipped item verifying its reading in no round of its own goes
		// by time, not by round: it is neither in an implicit round nor a
		// candidate, and the page lists it under verifying.
		if v.Round == "" && iv.Stage == StageShippedVerifying {
			continue
		}
		if v.Round != "" && v.Dropped == "" && v.HandedTo == nil {
			if i, ok := at[v.Round]; ok {
				out[i].Rollup.add(iv)
			}
		}
		if v.Round == "" && v.Dropped == "" && v.HandedTo == nil {
			if i, ok := implicitOf[goalOf(iv.ID, line, latest)]; ok {
				out[i].Items = append(out[i].Items, iv.ID)
				if iv.Status == StateOK {
					out[i].Outcomes[OutcomeDone]++
				} else {
					out[i].Outcomes[OutcomeInRound]++
				}
				out[i].Rollup.add(iv)
				continue
			}
		}
		if real > 0 && v.Round == "" && v.Dropped == "" && v.HandedTo == nil && iv.Status != StateOK &&
			(len(covered) == 0 || covered[goalOf(iv.ID, line, latest)]) {
			candidates = append(candidates, CandidateView{ID: iv.ID, Title: iv.Title, AddedAt: iv.Since, Status: iv.Status})
		}
	}
	for i := range out {
		out[i].Rollup.finish()
		out[i].ReadyToClose = out[i].Rollup.readyToClose()
	}
	sort.Slice(candidates, func(i, j int) bool { return idLess(candidates[i].ID, candidates[j].ID) })
	return out, candidates
}

// implicitGoals answers the line's goals no round serves (names it in its
// goals or as its parent), in id order: each reads as one default round so
// every goal has at least one (10-cockpit/I25). Superseded or dropped goals
// have none.
func implicitGoals(line string, latest map[string]Version, served map[string]bool) []Version {
	var gs []Version
	for id, v := range latest {
		if v.Line == line && v.Kind == KindGoal && !served[id] && v.Dropped == "" && v.HandedTo == nil {
			gs = append(gs, v)
		}
	}
	sort.Slice(gs, func(i, j int) bool { return idLess(gs[i].ID, gs[j].ID) })
	return gs
}

// goalStandards answers the standards whose parent is the goal, in id order.
func goalStandards(goal string, latest map[string]Version) []string {
	out := []string{}
	for id, v := range latest {
		if v.Kind == KindStandard && v.Parent == goal && v.Dropped == "" {
			out = append(out, id)
		}
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i], out[j]) })
	return out
}
