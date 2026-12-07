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

var roundRE = regexp.MustCompile(`^([a-z0-9][a-z0-9-]{0,62})/R[1-9][0-9]{0,4}$`)

// checkRound holds the round fields to the kinds they belong to.
func (e Entry) checkRound() error {
	if e.DeferredTo != "" && !roundRE.MatchString(e.DeferredTo) {
		return eventlog.Invalid("deferred_to names a round, <line>/R<n>")
	}
	if e.VerifyAfter != "" {
		if _, ok := verifyAfter(e.VerifyAfter); !ok {
			return eventlog.Invalid("verify_after is <n>h or <n>d, 1 to 9999, e.g. 1d or 12h")
		}
	}
	if e.Round != "" {
		if m := roundRE.FindStringSubmatch(e.Round); m == nil || m[1] != e.Line {
			return eventlog.Invalid("round names a round of the item's own line, %s/R<n>", e.Line)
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
	for _, it := range e.Includes {
		if !itemRE.MatchString(it) {
			return eventlog.Invalid("includes names other lines' items, <line>/I<n>")
		}
	}
	return nil
}

// roundFits refuses a write that makes a second current round of the line:
// a line has one current round (5-approvals/I41). A round already current
// is written again even while another one is (two goals' rounds both
// current before the goal layer went): the line's page names the other with
// a notice until one is ended. That an item's round is a round of its line
// is the field table's (refsFit), also for a dropped item.
func roundFits(e Entry, latest map[string]Version) error {
	now := time.Now()
	if e.Kind != KindRound || roundState(e, now) != RoundCurrent {
		return nil
	}
	if prev, ok := latest[e.ID]; ok && prev.Kind == KindRound && roundState(prev.Entry, now) == RoundCurrent {
		return nil
	}
	for id, v := range latest {
		if id != e.ID && v.Line == e.Line && v.Kind == KindRound && roundState(v.Entry, now) == RoundCurrent {
			return eventlog.Invalid("%s is the current round of %s: end it before starting %s", id, e.Line, e.ID)
		}
	}
	return nil
}

// refsFit refuses an entry naming, in a field whose rule in the field table
// says its ids must hold entries (fields.go), an id that holds no entry of
// the kind named. A dropped, handed-over or moved item is held to its round
// (and the item it moved to) only, so a line can close what it cannot fix.
func refsFit(e Entry, latest map[string]Version) error {
	check := e
	if e.Kind == KindItem && (e.Dropped != "" || e.away()) {
		check = Entry{ID: e.ID, Line: e.Line, Kind: e.Kind, Round: e.Round, MovedTo: e.MovedTo}
	}
	if bad := refsMissing(check, latest); len(bad) > 0 {
		return eventlog.Invalid("%s names what the ledger does not hold: %s; write it first", e.ID, strings.Join(bad, ", "))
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
	ID    string `json:"id"`
	Title string `json:"title"`
	Text  string `json:"text,omitempty"`
	// Goals and Parent are the goals the round was stored as serving; a
	// write no longer takes them (5-approvals/I41), and nothing computes
	// from them. Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	Goals  []string `json:"goals"`
	Parent string   `json:"parent,omitempty"`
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
	// items_delivered equals its items_total, at least one). A round holds
	// items only: no standard holds it or closes it; standards are the
	// line's scorecard (5-approvals/I41, m_01M96HPAW6WDC5NQF9M3ZWVPHP).
	ReadyToClose bool `json:"ready_to_close"`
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

// standardByAudit is the state of a standard that names no reading, from
// the audit's newest conclusion on it: 达到 is met, 部分 or 没达到 is warn,
// none is unmeasured. A one-off acceptance has no reading to bind; the line
// that did the work does not mark its own standard met, the audit does
// (10-cockpit/R2 12-05: S9 and S10 were accepted once and read unmeasured).
func standardByAudit(v Verdict, audited bool) (status, reason string) {
	if !audited {
		return StateUnknown, "unmeasured: the standard names no reading and the audit has concluded nothing on it"
	}
	switch v.Verdict {
	case auditReached:
		return StateOK, "the audit concluded 达到 on " + v.At.Format("2006-01-02")
	case auditPartly, auditMissed:
		return StateWarn, "the audit concluded " + v.Verdict + " on " + v.At.Format("2006-01-02")
	}
	return StateUnknown, "the audit's conclusion reads " + v.Verdict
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

// CandidateView is an open item (not ok) of a line that has rounds but
// names none: a candidate for the next round.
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
// round answers nothing. Only written rounds are read: a round is its
// line's, and an item in no round is in the line's Backlog (5-approvals/I41).
func rounds(line string, latest map[string]Version, items []ItemView, now time.Time) ([]RoundView, []CandidateView) {
	var out []RoundView
	at := map[string]int{}
	for id, v := range latest {
		if v.Line != line || v.Kind != KindRound {
			continue
		}
		out = append(out, RoundView{ID: id, Title: v.Title, Text: v.Text, Goals: nonNil(v.Goals), Parent: v.Parent, Archived: v.Archived,
			Included: []IncludedItem{}, PlannedStart: v.PlannedStart, Started: v.Started, Ended: v.Ended, DecidedBy: v.DecidedBy, Refs: nonNil(v.Refs),
			Version: v.Version, ExpectedClose: v.ExpectedClose, ChangedAt: v.At, State: roundState(v.Entry, now), Items: []string{},
			Outcomes: map[string]int{}, CarriedTo: map[string]int{}, Rollup: newRollup()})
	}
	if len(out) == 0 {
		return nil, nil
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i].ID, out[j].ID) })
	for i, r := range out {
		at[r.ID] = i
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
		// A shipped item verifying its reading in no round goes by time, not
		// by round: it is not a candidate, and the page lists it under
		// verifying.
		if v.Round == "" && iv.Stage == StageShippedVerifying {
			continue
		}
		if v.Round != "" && v.Dropped == "" && !v.away() {
			if i, ok := at[v.Round]; ok {
				out[i].Rollup.add(iv)
			}
		}
		if v.Round == "" && v.Dropped == "" && !v.away() && iv.Status != StateOK {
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
