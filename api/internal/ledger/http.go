package ledger

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"net/http"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Host is what the routes stand on (the agent runtime's routes lend it).
type Host interface {
	DB() eventlog.DB
	Writer(*http.Request) (actor.Writer, error)
	Decode(w http.ResponseWriter, r *http.Request, v any) bool
	JSON(w http.ResponseWriter, status int, v any)
	Fail(w http.ResponseWriter, err error)
}

// Routes serve the ledgers: GET /ledger/lines, GET /ledger/lines/{line},
// GET /ledger/entry?id=, PUT /ledger/entry.
type Routes struct {
	Host     Host
	Seats    Seats
	Evidence Evidence
	// Debt reads the lines' technical debt (debt.go).
	Debt Debt
	// Rows keeps the ledger's rows between reads (nil: each page reads them).
	Rows *RowsCache
	// recorded stands in for agentrt.ledger_delivery and rows for the
	// ledger's events when set (a snapshot's replay, snapshot.go).
	recorded map[string]recordedRow
	rows     []eventlog.Row
}

// LineView is one line on the all-lines page: its open items counted by
// state, how many are done, its current round, Backlog and scorecard, and
// whether the line is alive.
type LineView struct {
	ID string `json:"id"`
	// Goal is the title of the line's first goal, "" when it has none.
	// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	Goal           string         `json:"goal"`
	Counts         map[string]int `json:"counts"`
	Unmeasured     int            `json:"unmeasured"`
	Items          int            `json:"items"`
	Done           int            `json:"done"`
	LastEvidenceAt *time.Time     `json:"last_evidence_at"`
	LastWriteAt    time.Time      `json:"last_write_at"`
	Liveness       Liveness       `json:"liveness"`
	// Rollup is the line page's rollup.
	Rollup Rollup `json:"rollup"`
	// Headline is the one thing on the line most worth a look, or nil when
	// nothing is open but ok, info and done.
	Headline *Headline `json:"headline,omitempty"`
	// LastReviewAt is when the line's newest self-review item was written,
	// and ReviewAgeDays how many whole days ago; both nil when the line has
	// none. A self-review is an item whose title starts with 自评 or
	// "self-review" (any case). ISSUE-118.
	LastReviewAt  *time.Time `json:"last_review_at"`
	ReviewAgeDays *int       `json:"review_age_days"`
	// Debt is how many TECH_DEBT entries name the line's domains; nil when
	// the debt file is not read (not measured). GET /ledger/debt?line= lists
	// them.
	Debt *int `json:"debt"`
	// Acceptance counts the line's items by where their acceptance stands,
	// open and done alike, with their ids.
	Acceptance Acceptance `json:"acceptance"`
	// CurrentRound, Backlog, Scorecard and Notices are the line page's.
	CurrentRound *CurrentRound `json:"current_round"`
	Backlog      Backlog       `json:"backlog"`
	Scorecard    []ScoreRow    `json:"scorecard"`
	Notices      []string      `json:"notices"`
}

// Acceptance is where a line's items stand on being accepted, done and open
// ones alike: accepted (the audit concluded 达到 on the item), shipped and
// verifying, verify overdue, and shipped with nothing to accept it by: status
// ok, no accepted_at, no audit conclusion and no standard with a reading, so
// nobody asked for the check and the audit does not see it either
// (m_01M964HREFDVGKF7XA0J5QDS9N, the audit progress page). shipped_verifying
// and verify_overdue count the items whose Verification.State is verifying
// and overdue, as the rollup's items_shipped_verifying and
// items_verify_overdue do (5-approvals/I31).
type Acceptance struct {
	Accepted              int        `json:"accepted"`
	AcceptedIDs           []string   `json:"accepted_ids"`
	ShippedVerifying      int        `json:"shipped_verifying"`
	ShippedVerifyingIDs   []string   `json:"shipped_verifying_ids"`
	NextVerifyDue         *time.Time `json:"next_verify_due"`
	VerifyOverdue         int        `json:"verify_overdue"`
	VerifyOverdueIDs      []string   `json:"verify_overdue_ids"`
	ShippedUnrequested    int        `json:"shipped_unrequested"`
	ShippedUnrequestedIDs []string   `json:"shipped_unrequested_ids"`
	// PartlyUnfixed names the line's verifications the audit (or the line,
	// for self) concluded 部分 on, with no newer conclusion, whose fixed_by
	// is not all delivered or names nothing: check state short, "concluded
	// 部分", as GET /ledger/lines/{line} reads it (12-audit's measure,
	// m_01M9AHY1FFTHWNHA9TXNSVHNDP).
	PartlyUnfixed    int      `json:"partly_unfixed"`
	PartlyUnfixedIDs []string `json:"partly_unfixed_ids"`
	// DeliveredAt is when each item in the lists above was delivered, by id
	// (10-cockpit, m_01M96RADP974864MYHB1JSEGS6); an item not delivered yet
	// is not in it.
	DeliveredAt map[string]time.Time `json:"delivered_at"`
}

func newAcceptance() Acceptance {
	return Acceptance{AcceptedIDs: []string{}, ShippedVerifyingIDs: []string{}, VerifyOverdueIDs: []string{}, ShippedUnrequestedIDs: []string{},
		PartlyUnfixedIDs: []string{}, DeliveredAt: map[string]time.Time{}}
}

// add counts one item. A note is not counted.
func (a *Acceptance) add(iv ItemView) {
	if iv.Kind != KindItem {
		return
	}
	mark := func() {
		if d := iv.Delivery; d != nil && d.Delivered && d.DeliveredAt != nil {
			if a.DeliveredAt == nil {
				a.DeliveredAt = map[string]time.Time{}
			}
			a.DeliveredAt[iv.ID] = d.DeliveredAt.UTC()
		}
	}
	if iv.AcceptedAt != nil {
		a.Accepted++
		a.AcceptedIDs = append(a.AcceptedIDs, iv.ID)
		mark()
	}
	switch iv.verifyState() {
	case VerifyVerifying:
		a.ShippedVerifying++
		a.ShippedVerifyingIDs = append(a.ShippedVerifyingIDs, iv.ID)
		mark()
		if d := iv.verifyDue(); d != nil && (a.NextVerifyDue == nil || d.Before(*a.NextVerifyDue)) {
			at := *d
			a.NextVerifyDue = &at
		}
		return
	case VerifyOverdue:
		a.VerifyOverdue++
		a.VerifyOverdueIDs = append(a.VerifyOverdueIDs, iv.ID)
		mark()
		return
	}
	if iv.AcceptedAt != nil || iv.Status != StateOK || iv.MeasuredBy == MeasuredByReading {
		return
	}
	for _, ev := range iv.Evidence {
		if ev.Kind == "audit" {
			return
		}
	}
	a.ShippedUnrequested++
	a.ShippedUnrequestedIDs = append(a.ShippedUnrequestedIDs, iv.ID)
	mark()
}

// merge adds another line's counts, keeping the earliest verify_due; ids stay
// on the lines.
func (a *Acceptance) merge(o Acceptance) {
	a.Accepted += o.Accepted
	a.ShippedVerifying += o.ShippedVerifying
	a.VerifyOverdue += o.VerifyOverdue
	a.ShippedUnrequested += o.ShippedUnrequested
	a.PartlyUnfixed += o.PartlyUnfixed
	if d := o.NextVerifyDue; d != nil && (a.NextVerifyDue == nil || d.Before(*a.NextVerifyDue)) {
		a.NextVerifyDue = d
	}
}

// isReview says whether an item's title marks it as the line's self-review.
func isReview(title string) bool {
	t := strings.TrimSpace(title)
	return strings.HasPrefix(t, "自评") || len(t) >= 11 && strings.EqualFold(t[:11], "self-review")
}

// lastReview is when the newest self-review item of a line was first
// written; later versions of the same item (marking it done) do not move it.
func lastReview(line string, latest map[string]Version, all map[string][]Version) *time.Time {
	var last *time.Time
	for id, v := range latest {
		if v.Line != line || v.Kind != KindItem || !isReview(v.Title) {
			continue
		}
		if at := firstAt(all[id]); last == nil || at.After(*last) {
			last = &at
		}
	}
	return last
}

// Headline names the entry a line's row leads with: a failing item, then a
// warning item or reading, then pending, waiting (the soonest to run out
// first) and unmeasured.
type Headline struct {
	ID     string     `json:"id"`
	Title  string     `json:"title"`
	Status string     `json:"status"`
	Reason string     `json:"status_reason"`
	Until  *time.Time `json:"until,omitempty"`
}

// headlineRank orders states for a headline; states not listed never lead.
var headlineRank = map[string]int{StateFail: 0, StateWarn: 1, StatePending: 2, StateBoundary: 3, StateUnknown: 4}

func headline(d LineDetail) *Headline {
	var best *Headline
	better := func(h Headline) bool {
		if best == nil {
			return true
		}
		if headlineRank[h.Status] != headlineRank[best.Status] {
			return headlineRank[h.Status] < headlineRank[best.Status]
		}
		if h.Until != nil && best.Until != nil {
			return h.Until.Before(*best.Until)
		}
		return h.Until != nil && best.Until == nil
	}
	consider := func(h Headline) {
		if _, ok := headlineRank[h.Status]; ok && better(h) {
			best = &h
		}
	}
	for _, it := range d.Items {
		consider(Headline{ID: it.ID, Title: it.Title, Status: it.Status, Reason: it.Reason, Until: it.Until})
	}
	for _, s := range d.Standards {
		if s.Reading != nil && s.Reading.Status == StateWarn {
			consider(Headline{ID: s.ID, Title: s.Title, Status: StateWarn, Reason: s.Reading.Reason})
		}
	}
	return best
}

// StandardView is a standard of a line, with its version and, when it names
// a reading, the number the platform gives for it now.
type StandardView struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
	Title   string `json:"title"`
	Text    string `json:"text"`
	Measure string `json:"measure"`
	// Parent is the goal the standard was stored under, if any.
	// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	Parent    string       `json:"parent,omitempty"`
	ChangedAt time.Time    `json:"changed_at"`
	Reading   *ReadingView `json:"reading,omitempty"`
}

// ReadingView is a standard's reading now: ok when the value is at or under
// its target, warn over it, unknown when the platform cannot give it.
type ReadingView struct {
	ReadingRef
	Value  *float64 `json:"value"`
	Status string   `json:"status"`
	Reason string   `json:"reason"`
}

// ItemView is an item of a line with its computed state.
type ItemView struct {
	ID    string `json:"id"`
	Kind  string `json:"kind"`
	Title string `json:"title"`
	Text  string `json:"text,omitempty"`
	// Parent is the goal (or item) the entry was stored under, if any.
	// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	Parent     string   `json:"parent,omitempty"`
	Standards  []string `json:"standards"`
	Work       []string `json:"work"`
	Commits    []string `json:"commits"`
	Superseded []string `json:"superseded,omitempty"`
	Dropped    string   `json:"dropped,omitempty"`
	WaitingOn  string   `json:"waiting_on,omitempty"`
	Request    string   `json:"request,omitempty"`
	Refs       []string `json:"refs"`
	// Measure is the item's own word on how its landing is measured, when
	// neither a standard's reading nor its commits say it.
	Measure string `json:"measure,omitempty"`
	// MeasuredBy says what measures the item's landing: reading (it cites a
	// standard bound to a reading), commits (its Work ids or commits), self
	// (only its own measure text) or none. Items only.
	MeasuredBy string `json:"measured_by,omitempty"`
	// DeliveredBy are the items, of any line, whose states the item's state
	// is read from.
	DeliveredBy []string `json:"delivered_by,omitempty"`
	// Archived is why the line put the entry away, ArchivedSaid who did and
	// when; a line's page leaves it out by default.
	Archived     string `json:"archived,omitempty"`
	ArchivedSaid *Said  `json:"archived_said,omitempty"`
	// More is the line's word that the item has work to come beyond its
	// commits.
	More    bool      `json:"more,omitempty"`
	Version int       `json:"version"`
	Since   time.Time `json:"since"`
	// ChangedAt is when the item's newest version was written (Since is its
	// first), so a page can show how long it has gone without an update.
	ChangedAt time.Time `json:"changed_at"`
	Wait      *Wait     `json:"wait,omitempty"`
	// WaitSaid is who wrote the wait as it stands and when (the oldest
	// version of the run that keeps it); the wait runs out at Until.
	WaitSaid *Said   `json:"wait_said,omitempty"`
	HandedTo *Handed `json:"handed_to,omitempty"`
	Revisit  string  `json:"revisit,omitempty"`
	// Line is the line an item handed in comes from.
	Line string `json:"line,omitempty"`
	// Round is the round the item is in now; Rounds every stay of it in a
	// round, with how it left, read from its versions (rounds.go).
	Round  string      `json:"round,omitempty"`
	Rounds []RoundStay `json:"rounds,omitempty"`
	// Verifies, How, After, Owner and FixedBy: a verification's own fields.
	Verifies []string `json:"verifies,omitempty"`
	How      string   `json:"how,omitempty"`
	After    string   `json:"after,omitempty"`
	Owner    string   `json:"owner,omitempty"`
	FixedBy  []string `json:"fixed_by,omitempty"`
	// Implicit marks a verification read from an item's own standards and
	// the audit's conclusion on it (id <item>/V), not written.
	Implicit bool `json:"implicit,omitempty"`
	// Rollup sums the items under a goal (through their stored parents);
	// goals only. Deprecated: read current_round, backlog and scorecard; the
	// goals list stays, only this rollup is removed once the Console reads
	// them (5-approvals/I44).
	Rollup *Rollup `json:"rollup,omitempty"`
	// GoalState is a goal's state: open, archived or dropped; NotedIn and
	// SupersededBy are its own (5-approvals/I45). Goals only.
	GoalState    string `json:"state,omitempty"`
	NotedIn      string `json:"noted_in,omitempty"`
	SupersededBy string `json:"superseded_by,omitempty"`
	// Flow is where an open item stands now (flow.go); only on a line's own
	// page.
	Flow *Flow `json:"flow,omitempty"`
	State
}

// Rollup sums a set of a line's items (kind item, not decided, dropped or
// handed out), all computed from their states: ItemsDone are ok, ItemsUnknown
// are unmeasured and kept out of ItemsOpen (those with a key and no evidence
// are also ItemsNotStarted), ItemsOpen are the rest. The
// commits are the sum of the items' Progress.
type Rollup struct {
	ItemsDone    int `json:"items_done"`
	ItemsOpen    int `json:"items_open"`
	ItemsUnknown int `json:"items_unknown"`
	// ItemsNotStarted are the unknown items that name what measures them
	// (a Work id, commits, delivering items or a standard with a reading)
	// and have no evidence yet: not started, counted as 0 done.
	ItemsNotStarted int `json:"items_not_started"`
	// ItemsCounted is PercentDone's denominator: done, open and not started.
	ItemsCounted int `json:"items_counted"`
	// ItemsTotal is every item the rollup sums, unmeasured ones included.
	ItemsTotal int `json:"items_total"`
	// ItemsUnread are the items whose state was not read on this page
	// (State.Unread): counted in neither done nor open, and while any is,
	// PercentDone is nil.
	ItemsUnread int `json:"items_unread"`
	// ItemsCountsUnread are the items read delivered while their commits
	// were not all read (State.CountsUnread): counted as their status says,
	// so commits_done and items_done may fall short of what a full read
	// gives while this is above 0. A reader comparing counts over time (the
	// release drift probe) skips such a read.
	ItemsCountsUnread int `json:"items_counts_unread"`
	// ItemsShippedVerifying are the delivered items whose Verification.State
	// is verifying: a reading of a standard they cite is short, before its
	// verify_due. ItemsVerifyOverdue are those whose Verification.State is
	// overdue: the reading still short past verify_due. Either kind reads by
	// its delivery (done when delivered), not by the reading, so both are
	// counted in ItemsDone or ItemsOpen as their status says
	// (5-approvals/I31).
	ItemsShippedVerifying int `json:"items_shipped_verifying"`
	ItemsVerifyOverdue    int `json:"items_verify_overdue"`
	// ItemsDelivered are the items whose Delivery says delivered: from
	// commits alone, apart from readings, audit and waits; PercentDelivered
	// is them over ItemsTotal in percent, one decimal (nil when there are no
	// items or any is not read yet); LeftIDs are the items not delivered, on
	// a line or round (the overview's sum keeps only the counts).
	ItemsDelivered   int            `json:"items_delivered"`
	PercentDelivered *float64       `json:"percent_delivered"`
	LeftIDs          []string       `json:"left_ids,omitempty"`
	ByState          map[string]int `json:"by_state"`
	CommitsDone      int            `json:"commits_done"`
	CommitsTotal     int            `json:"commits_total"`
	// InRounds and Backlog split a goal's items (goals only) by whether the
	// item names a round of its line now: the two ItemsDelivered and
	// ItemsTotal add up to the goal's. Backlog.IDs are its open items (not
	// ok) naming no round (10-cockpit/I40).
	// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	InRounds *Split       `json:"in_rounds,omitempty"`
	Backlog  *GoalBacklog `json:"backlog,omitempty"`
	// PercentDone is ItemsDone over done, open and not started items in
	// percent, one decimal, by RollupRule; nil when there are none. Items
	// that nothing measures (measured_by none or self) are left out.
	PercentDone *float64 `json:"percent_done"`
	Rule        string   `json:"rule"`
	// MeasuredBy counts the items by what measures their landing (reading,
	// commits, self, none).
	MeasuredBy map[string]int `json:"measured_by"`
}

// RollupRule names how PercentDone is computed; a change to the rule
// changes its version.
const RollupRule = "items-v3: items_done / (items_done + items_open + items_not_started); items nothing measures (measured_by none or self) are left out; none while any item is not read yet (items_unread)"

// finish sets the percent from the counts.
func (r *Rollup) finish() {
	r.Rule = RollupRule
	r.PercentDone, r.PercentDelivered = nil, nil
	r.ItemsCounted = r.ItemsDone + r.ItemsOpen + r.ItemsNotStarted
	if r.ItemsUnread > 0 {
		return
	}
	if n := r.ItemsCounted; n > 0 {
		p := math.Round(float64(r.ItemsDone)*1000/float64(n)) / 10
		r.PercentDone = &p
	}
	if r.ItemsTotal > 0 {
		p := math.Round(float64(r.ItemsDelivered)*1000/float64(r.ItemsTotal)) / 10
		r.PercentDelivered = &p
	}
}

// readyToClose says every item summed is delivered, and there is one.
func (r *Rollup) readyToClose() bool {
	return r != nil && r.ItemsTotal > 0 && r.ItemsDelivered == r.ItemsTotal
}

// merge adds another rollup's counts.
func (r *Rollup) merge(o Rollup) {
	r.ItemsDone += o.ItemsDone
	r.ItemsOpen += o.ItemsOpen
	r.ItemsUnknown += o.ItemsUnknown
	r.ItemsNotStarted += o.ItemsNotStarted
	r.ItemsTotal += o.ItemsTotal
	r.ItemsUnread += o.ItemsUnread
	r.ItemsCountsUnread += o.ItemsCountsUnread
	r.ItemsShippedVerifying += o.ItemsShippedVerifying
	r.ItemsVerifyOverdue += o.ItemsVerifyOverdue
	r.ItemsDelivered += o.ItemsDelivered
	r.CommitsDone += o.CommitsDone
	r.CommitsTotal += o.CommitsTotal
	for k, v := range o.ByState {
		r.ByState[k] += v
	}
	for k, v := range o.MeasuredBy {
		r.MeasuredBy[k] += v
	}
}

func newRollup() *Rollup {
	return &Rollup{ByState: map[string]int{StateOK: 0, StateWarn: 0, StateFail: 0, StatePending: 0, StateUnknown: 0, StateBoundary: 0},
		MeasuredBy: map[string]int{MeasuredByReading: 0, MeasuredByItems: 0, MeasuredByCommits: 0, MeasuredBySelf: 0, MeasuredByNone: 0}}
}

func (r *Rollup) add(iv ItemView) {
	r.ByState[iv.Status]++
	r.ItemsTotal++
	if iv.Delivery != nil && iv.Delivery.Delivered {
		r.ItemsDelivered++
	} else {
		r.LeftIDs = append(r.LeftIDs, iv.ID)
	}
	if iv.MeasuredBy != "" {
		r.MeasuredBy[iv.MeasuredBy]++
	}
	switch iv.verifyState() {
	case VerifyVerifying:
		r.ItemsShippedVerifying++
	case VerifyOverdue:
		r.ItemsVerifyOverdue++
	}
	switch {
	case iv.Unread:
		r.ItemsUnread++
		return
	case iv.CountsUnread:
		r.ItemsCountsUnread++
	}
	switch iv.Status {
	case StateOK:
		r.ItemsDone++
	case StateUnknown:
		r.ItemsUnknown++
		// Not started: unknown with no commit read (an item whose commits'
		// PROD reach is not read has started).
		switch iv.MeasuredBy {
		case MeasuredByCommits, MeasuredByItems, MeasuredByReading:
			if iv.Progress == nil {
				r.ItemsNotStarted++
			}
		}
	default:
		r.ItemsOpen++
	}
	if p := iv.Progress; p != nil {
		r.CommitsDone += p.Done
		r.CommitsTotal += p.Total
	}
}

// DoneView is how many of a line's items are done, and the latest few.
// All is every done item, newest evidence first, only on request (?done=all,
// or ?done=<line>/R<n> for the ones that were in that round): a line's page
// counted 5 of its 9 done items by the latest few (10-cockpit, 2026-12-05).
type DoneView struct {
	Count  int        `json:"count"`
	Recent []ItemView `json:"recent"`
	All    []ItemView `json:"all,omitempty"`
	every  []ItemView
}

// RefView flags an item citing a standard that changed after the item was
// last written.
type RefView struct {
	Item        string `json:"item"`
	Standard    string `json:"standard"`
	VersionSeen int    `json:"version_seen"`
	VersionNow  int    `json:"version_now"`
}

// LineDetail is one line's page.
type LineDetail struct {
	ID string `json:"id"`
	// Goals are the line's goals, standalone (5-approvals/I45), in id
	// order, archived and dropped ones too (state says which; fold leaves
	// them out), each with noted_in and superseded_by.
	Goals []ItemView `json:"goals"`
	// Goal is the first goal's title.
	// Deprecated: read goals; removed once the Console reads them (5-approvals/I44).
	Goal      string         `json:"goal"`
	Standards []StandardView `json:"standards"`
	// Items are the open items (and notes); done ones are folded into Done.
	Items []ItemView `json:"items"`
	Done  DoneView   `json:"done"`
	// Rollup sums all the line's items, done ones included.
	Rollup Rollup `json:"rollup"`
	// CurrentRound is the line's current round (nil when it has none);
	// Notices name any other round that also reads current. Backlog is its
	// items in no round not delivered; Scorecard a row per standard
	// (5-approvals/I41).
	CurrentRound *CurrentRound `json:"current_round"`
	Notices      []string      `json:"notices"`
	Backlog      Backlog       `json:"backlog"`
	Scorecard    []ScoreRow    `json:"scorecard"`
	Decided      []ItemView    `json:"decided"`
	HandedOut    []ItemView    `json:"handed_out"`
	HandedIn     []ItemView    `json:"handed_in"`
	Refs         []RefView     `json:"refs"`
	Liveness     Liveness      `json:"liveness"`
	// Daily is the last ?days= Chicago days, oldest first (absent without
	// ?days=).
	Daily []DayView `json:"daily,omitempty"`
	// WindowDays is how far back the commits an item's state counts reach;
	// an item with a Work id and no commit in it reads unmeasured.
	WindowDays int       `json:"window_days"`
	ComputedAt time.Time `json:"computed_at"`
	// Debt is the line's TECH_DEBT count as on LineView (GET /ledger/lines/{line} only).
	Debt *int `json:"debt,omitempty"`
	// Rounds are the line's rounds in id order and Candidates its open
	// items no round holds; both absent for a line with no round.
	Rounds     []RoundView     `json:"rounds,omitempty"`
	Candidates []CandidateView `json:"candidates,omitempty"`
	// Verifying are the line's delivered items a short reading is being
	// verified on (Verification.State verifying), by verify_due. They read
	// by their delivery like any item (5-approvals/I31).
	Verifying []VerifyingView `json:"verifying"`
	// Verifications are the line's verifications (kind verification), by
	// id, each with its check; they count in no rollup and no round.
	Verifications []ItemView `json:"verifications"`
	// Archived counts what the page leaves out by default (archived items
	// and rounds, past rounds), with ids; only with ?fold=true.
	Archived *ArchivedView `json:"archived,omitempty"`
	// Moved are the line's items that moved to another line (moved_to,
	// 5-approvals/I43): counted in nothing on this page; each reads, and is
	// counted, as the item it moved to on that line's page.
	Moved IDCount `json:"moved"`
}

// recentDone is how many done items a line's page lists.
const recentDone = 5

func (rt Routes) load(ctx context.Context) (map[string]Version, map[string][]Version, []Commit, error) {
	var latest map[string]Version
	var all map[string][]Version
	if rt.rows != nil {
		latest, all = fold(rt.rows)
	} else if rt.Rows != nil {
		rows, err := rt.Rows.read(ctx, rt.Host.DB())
		if err != nil {
			return nil, nil, nil, err
		}
		stepsOf(ctx).done("rows")
		latest, all = fold(rows)
		stepsOf(ctx).done("fold")
	} else if err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		var err error
		latest, all, err = readAll(ctx, tx)
		return err
	}); err != nil {
		return nil, nil, nil, err
	}
	pageVersions(ctx, all)
	stepsOf(ctx).done("versions")
	var commits []Commit
	if rt.Evidence.Commits != nil {
		var err error
		if commits, err = rt.Evidence.Commits(ctx); err != nil {
			if why, ok := ctx.Value(commitsUnreadKey{}).(*string); ok {
				*why = err.Error()
			}
		}
	}
	stepsOf(ctx).done("commits")
	return latest, all, commits, nil
}

func (rt Routes) now() time.Time {
	if rt.Evidence.Now != nil {
		return rt.Evidence.Now()
	}
	return time.Now()
}

func (rt Routes) state(ctx context.Context, e Entry, commits []Commit) State {
	if why, ok := ctx.Value(commitsUnreadKey{}).(*string); ok && *why != "" && (len(e.Work) > 0 || len(e.Commits) > 0) {
		st := rt.stateOf(ctx, e, nil)
		if st.Status == StateUnknown {
			st.Status, st.Reason = StatePending, "commits not read yet ("+*why+"); read again in a minute"
		}
		if st.Delivery != nil {
			st.Delivery = &Delivery{Why: "commits not read yet (" + *why + ")"}
		}
		st.Unread = st.Status != StateOK
		// The delivery the platform recorded under this version stands in
		// (deliveryrecord.go): the item is read, its status waits.
		if d, ok := rt.recordedFor(ctx, e.ID); ok && e.Kind == KindItem && e.Dropped == "" && !e.away() {
			st.Delivery, st.Unread, st.CountsUnread = d, false, true
		}
		return st
	}
	// The releases are read from the commits as they came: the page keeps
	// one answer for every item, and the steps below are one item's.
	released := commits
	commits, unread := rt.markReleaseStep(ctx, e, commits)
	st := rt.stateOf(ctx, e, commits)
	if e.Kind == KindItem && e.Dropped == "" && !e.away() {
		st.Delivery = rt.carry(ctx, e, keepDelivered(st.Delivery, versionsOf(ctx, e.ID), st.mine, pageReleases(ctx, released)))
		// Not delivered while some of its commits' PROD or main is not read:
		// the item is not read, not undelivered (rollups count it in
		// items_unread and give no percent), whatever its other commits
		// are, since an unread commit may hold the moment it was delivered.
		// PROD 2026-12-06 19:17 CT: 10-cockpit/I2 read 21 of 89 commits
		// live, 68 not read, and counted undelivered.
		if d := st.Delivery; d != nil && !d.Delivered && d.Stages != nil && d.Stages.Unread > 0 && !e.More {
			st.Unread = true
			// Recorded delivered under this version: it stays delivered.
			if rd, ok := rt.recordedFor(ctx, e.ID); ok && rd.Delivered {
				st.Delivery, st.Unread, st.CountsUnread = rd, false, true
			}
		} else if d != nil && len(unread) == 0 && (d.Delivered || d.Stages == nil || d.Stages.Unread == 0) && len(e.DeliveredBy) == 0 {
			// An item delivered by others is recorded once follow has
			// put its final delivery in place (detail). A delivery is
			// recorded even with later commits not read: they are in
			// flight after it and cannot take it back. PROD 2026-12-06
			// 21:29 CT: 0-foundation-decouple/I2 and I26 served delivered
			// while their rows, written before 95424cdb5, read not
			// delivered, and no page wrote them again (plugin repos'
			// PROD never read).
			rt.record(ctx, e, d)
		}
	}
	// A commit whose release step is not read yet may take effect on main:
	// on main or on STG, it is not read, not "not on PROD". PROD 2026-12-06
	// 19:52 CT: governance-only infra commits an STG release had carried read
	// "on STG, not on PROD" for a fresh process and 3-4-verify-release-ci/I19,
	// I20, I21 fell to not delivered.
	stepUnread := false
	for i, x := range st.Evidence {
		if x.Kind == "commit" && (x.Note == noteOnMainNotOnPRD || x.Note == noteOnSTGNotOnPRD) && unread[x.Ref] {
			st.Evidence[i].Note = noteStepNotRead
			st.Unread = st.Status != StateOK
			stepUnread = true
		}
	}
	if stepUnread && e.Kind == KindItem && e.Dropped == "" && !e.away() {
		if rd, ok := rt.recordedFor(ctx, e.ID); ok && rd.Delivered {
			st.Delivery, st.Unread, st.CountsUnread = rd, false, true
		}
	}
	// Read, with some commits not: delivered (by its live commits or the
	// record) or done, but their part of the counts is not this read's.
	if !st.Unread && (stepUnread || st.Delivery != nil && st.Delivery.Stages != nil && st.Delivery.Stages.Unread > 0) {
		st.CountsUnread = true
	}
	return st
}

// goalStateOf is a goal's state: info, with the audit's newest conclusion
// on it as evidence when there is one, read as an item's is (8-4-cadence/I12:
// the Board's Met column reads it; 12-audit judged 10-cockpit/G2 部分).
func (rt Routes) goalStateOf(ctx context.Context, id string) State {
	st := State{Status: StateInfo, Reason: "a goal", Evidence: []EvidenceRef{}}
	if rt.Evidence.Audit == nil {
		return st
	}
	if v, ok, err := rt.Evidence.Audit(ctx, id); err == nil && ok {
		st.Reason = "a goal; the audit concluded " + v.Verdict
		st.Evidence = append(st.Evidence, EvidenceRef{Kind: "audit", Ref: v.Ref, At: v.At, Note: v.Verdict})
	}
	return st
}

func (rt Routes) stateOf(ctx context.Context, e Entry, commits []Commit) State {
	var v Verdict
	audited := false
	if rt.Evidence.Audit != nil {
		v, audited, _ = rt.Evidence.Audit(ctx, e.ID)
	}
	if e.Request == "" || e.Kind != KindItem || e.Dropped != "" || e.away() {
		return stateOf(e, commits, v, audited, rt.now())
	}
	kind, ref, _ := strings.Cut(e.Request, ":")
	if rt.Evidence.Request == nil {
		st := stateOf(e, commits, v, audited, rt.now())
		st.Reason += "; " + e.Request + " not read"
		return st
	}
	rs, found, err := rt.Evidence.Request(ctx, kind, ref)
	switch {
	case err != nil:
		st := stateOf(e, commits, v, audited, rt.now())
		st.Reason += "; " + e.Request + " not read: " + err.Error()
		return st
	case !found:
		return State{Status: StateWarn, Reason: "waits on " + e.Request + ", which does not exist", Evidence: []EvidenceRef{}}
	case rs.Open:
		return State{Status: StateBoundary, Reason: fmt.Sprintf("waits on %s (%s)", e.Request, rs.Status),
			Evidence: []EvidenceRef{{Kind: kind, Ref: e.Request, At: rs.At, Note: rs.Status}}}
	}
	// Decided or expired: the item no longer waits on it.
	e.WaitingOn, e.Wait = "", nil
	st := stateOf(e, commits, v, audited, rt.now())
	st.Reason += fmt.Sprintf("; %s %s", e.Request, rs.Status)
	st.Evidence = append(st.Evidence, EvidenceRef{Kind: kind, Ref: e.Request, At: rs.At, Note: rs.Status})
	return st
}

// readingWait bounds how long one page read waits for readings, all of them
// together. The evaluation readout computes a day's readings in several
// seconds after a restart and when its cache lapses (PROD 2026-12-05: the
// first GET /ledger/lines took about 9 s and the progress page timed out);
// a reading not ready by then reads pending, and its computation goes on. A
// kept readout answers at once and a cold one takes 5 s or more, so a longer
// wait only makes the page slow: at 2 s every page took over 2.1 s for the
// minutes after each release (PROD 2026-12-11).
const readingWait = time.Second

type readingDeadlineKey struct{}

// commitsUnreadKey holds, per page read, why the commits were not read (load
// fills it); items that need commits then read pending, not unmeasured.
type commitsUnreadKey struct{}

// withReadingWait sets the page's one deadline for readings (wall clock: a
// context deadline is, whatever clock the page reads states by).
func (Routes) withReadingWait(r *http.Request) *http.Request {
	ctx := context.WithValue(r.Context(), readingDeadlineKey{}, time.Now().Add(readingWait))
	return r.WithContext(withPageMemo(context.WithValue(ctx, commitsUnreadKey{}, new(string))))
}

func (rt Routes) reading(ctx context.Context, r *ReadingRef) *ReadingView {
	if r == nil {
		return nil
	}
	rv := &ReadingView{ReadingRef: *r, Status: StateUnknown, Reason: "the platform gives no such reading now"}
	if rt.Evidence.Reading == nil {
		return rv
	}
	rctx := ctx
	if at, set := ctx.Value(readingDeadlineKey{}).(time.Time); set {
		var cancel context.CancelFunc
		rctx, cancel = context.WithDeadline(ctx, at)
		defer cancel()
	}
	v, ok, err := rt.Evidence.Reading(rctx, *r)
	if err != nil && errors.Is(err, context.DeadlineExceeded) && ctx.Err() == nil {
		// The readout goes on computing without this page and keeps its
		// result; the next read finds it.
		rv.Status, rv.Reason = StatePending, "the reading is still being computed; read again in a few seconds"
		return rv
	}
	if err != nil || !ok {
		if err != nil {
			rv.Reason = err.Error()
		}
		return rv
	}
	rv.Value = &v
	switch {
	case r.Met(v):
		rv.Status, rv.Reason = StateOK, fmt.Sprintf("%g, target %g", v, r.Target)
	case r.Better == "higher":
		rv.Status, rv.Reason = StateWarn, fmt.Sprintf("%g under the target %g", v, r.Target)
	default:
		rv.Status, rv.Reason = StateWarn, fmt.Sprintf("%g over the target %g", v, r.Target)
	}
	return rv
}

func (rt Routes) liveness(ctx context.Context, line string, latest map[string]Version) Liveness {
	var l Liveness
	if rt.Evidence.Live != nil {
		l, _ = rt.Evidence.Live(ctx, line)
	}
	for _, v := range latest {
		if v.Line == line && (l.LastLedgerAt == nil || v.At.After(*l.LastLedgerAt)) {
			at := v.At
			l.LastLedgerAt = &at
		}
	}
	l.judge(rt.now())
	return l
}

// Split counts part of a goal's items.
// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
type Split struct {
	ItemsDelivered int `json:"items_delivered"`
	ItemsTotal     int `json:"items_total"`
}

// GoalBacklog is a goal's items naming no round: all of them counted as a
// Split, and Count open ones (not ok; dropped, handed out and decided items
// are summed nowhere) with their IDs, in id order.
// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
type GoalBacklog struct {
	Split
	Count int      `json:"count"`
	IDs   []string `json:"ids"`
}

// split counts a goal's item in InRounds or Backlog, by the round the item
// names now.
func (r *Rollup) split(iv ItemView, round string) {
	if r.InRounds == nil {
		r.InRounds, r.Backlog = &Split{}, &GoalBacklog{IDs: []string{}}
	}
	s := r.InRounds
	if round == "" {
		s = &r.Backlog.Split
		if iv.Status != StateOK {
			r.Backlog.Count++
			r.Backlog.IDs = append(r.Backlog.IDs, iv.ID)
		}
	}
	s.ItemsTotal++
	if iv.Delivery != nil && iv.Delivery.Delivered {
		s.ItemsDelivered++
	}
}

// goalOf is the goal of the line an entry sits under, following stored
// parents (bounded, so a cycle ends), or "" when none.
// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
func goalOf(id, line string, latest map[string]Version) string {
	for range 32 {
		v, ok := latest[id]
		if !ok || v.Parent == "" {
			return ""
		}
		p, ok := latest[v.Parent]
		if !ok || p.Line != line {
			return ""
		}
		if p.Kind == KindGoal {
			return p.ID
		}
		id = p.ID
	}
	return ""
}

// A goal's states (5-approvals/I45).
const (
	GoalOpen     = "open"
	GoalArchived = "archived"
	GoalDropped  = "dropped"
)

// goalState is a goal's state: dropped when it says so, archived when put
// away, else open.
func goalState(v Version) string {
	switch {
	case v.Dropped != "":
		return GoalDropped
	case v.Archived != "":
		return GoalArchived
	}
	return GoalOpen
}

func (rt Routes) detail(ctx context.Context, line string, latest map[string]Version, all map[string][]Version, commits []Commit) LineDetail {
	d := LineDetail{ID: line, WindowDays: rt.Evidence.WindowDays, Goals: []ItemView{}, Standards: []StandardView{}, Items: []ItemView{}, Done: DoneView{Recent: []ItemView{}},
		Decided: []ItemView{}, HandedOut: []ItemView{}, HandedIn: []ItemView{}, Refs: []RefView{}, Verifications: []ItemView{}, ComputedAt: time.Now().UTC(),
		Moved: IDCount{IDs: []string{}}}
	ids := make([]string, 0)
	for id, v := range latest {
		if v.Line == line || v.HandedTo != nil && v.HandedTo.Line == line {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return idLess(ids[i], ids[j]) })
	var done, every, checks []ItemView
	deliveries := map[string]*Delivery{}
	ends := roundEnds(line, latest)
	readings := map[string]*ReadingView{}
	total, byGoal := newRollup(), map[string]*Rollup{}
	tally := func(iv ItemView) {
		if iv.Kind != KindItem {
			return
		}
		total.add(iv)
		if g := goalOf(iv.ID, line, latest); g != "" {
			if byGoal[g] == nil {
				byGoal[g] = newRollup()
			}
			byGoal[g].add(iv)
			byGoal[g].split(iv, latest[iv.ID].Round)
		}
	}
	for _, id := range ids {
		v := latest[id]
		if v.MovedTo != "" {
			if v.Line == line {
				d.Moved.add(id)
			}
			continue
		}
		iv := ItemView{ID: v.ID, Kind: v.Kind, Title: v.Title, Text: v.Text, Parent: v.Parent, Standards: nonNil(v.Standards), Work: nonNil(v.Work), Commits: nonNil(v.Commits), Superseded: v.Superseded, Dropped: v.Dropped,
			WaitingOn: v.WaitingOn, Request: v.Request, Refs: nonNil(v.Refs), Version: v.Version, Since: firstAt(all[id]), ChangedAt: v.At, Wait: v.Wait, HandedTo: v.HandedTo,
			Revisit: v.Revisit, Measure: v.Measure, DeliveredBy: v.DeliveredBy, More: v.More, Archived: v.Archived}
		if v.Archived != "" {
			iv.ArchivedSaid = saidOf(all[id], archivedKey)
		}
		if v.Line != line { // handed in from another line
			iv.Line = v.Line
			iv.State = rt.state(ctx, Entry{ID: v.ID, Line: v.Line, Kind: v.Kind, Work: v.Work, Commits: v.Commits, Superseded: v.Superseded, Dropped: v.Dropped, Wait: v.Wait, WaitingOn: v.WaitingOn, Request: v.Request, More: v.More}, commits)
			d.HandedIn = append(d.HandedIn, iv)
			continue
		}
		switch v.Kind {
		case KindStandard:
			d.Standards = append(d.Standards, StandardView{ID: v.ID, Version: v.Version, Title: v.Title, Text: v.Text, Measure: v.Measure,
				Parent: v.Parent, ChangedAt: v.At, Reading: rt.reading(ctx, v.Reading)})
			continue
		case KindRound:
			continue
		case KindVerification:
			iv.Verifies, iv.How, iv.After, iv.Owner, iv.FixedBy = v.Verifies, v.How, v.After, v.Owner, v.FixedBy
			checks = append(checks, iv) // after the items, whose deliveries it reads
			continue
		case KindGoal:
			iv.State = rt.goalStateOf(ctx, v.ID)
			iv.GoalState, iv.NotedIn, iv.SupersededBy = goalState(v), v.NotedIn, v.SupersededBy
			d.Goals = append(d.Goals, iv)
			if d.Goal == "" {
				d.Goal = v.Title
			}
			continue
		}
		iv.State = rt.state(ctx, v.Entry, commits)
		if v.Wait != nil {
			iv.WaitSaid = saidOf(all[id], waitKey)
		}
		if v.Kind == KindItem {
			iv.MeasuredBy = measuredBy(v.Entry, latest)
			if len(v.DeliveredBy) > 0 && v.Dropped == "" && !v.away() {
				rt.follow(ctx, &iv.State, v.Entry, latest, commits)
				iv.Delivery = rt.carry(ctx, v.Entry, iv.Delivery)
			}
			// After follow: it puts a new Delivery in place (12-audit/V3 read
			// waiting_delivery on a delivered I24, 12-06).
			deliveries[v.ID] = iv.Delivery
			if len(v.DeliveredBy) > 0 && v.Dropped == "" && !v.away() && !iv.Unread && commitsRead(ctx) {
				rt.record(ctx, v.Entry, iv.Delivery)
			}
			rt.verify(ctx, &iv.State, v.Standards, latest, readings)
			if len(ends) > 0 {
				iv.Round, iv.Rounds = v.Round, stays(all[id], iv.State, ends)
			}
			every = append(every, iv)
		}
		switch {
		case v.Kind == KindDecided || v.Dropped != "":
			d.Decided = append(d.Decided, iv)
		case v.HandedTo != nil:
			d.HandedOut = append(d.HandedOut, iv)
		case iv.Status == StateOK:
			done = append(done, iv)
			tally(iv)
		default:
			d.Items = append(d.Items, iv)
			tally(iv)
		}
		for _, s := range v.Standards {
			seen, now := versionAt(all[s], v.At), latest[s].Version
			if now > 0 && seen < now {
				d.Refs = append(d.Refs, RefView{Item: v.ID, Standard: s, VersionSeen: seen, VersionNow: now})
			}
		}
	}
	for _, iv := range checks {
		iv.State = rt.checkState(ctx, latest[iv.ID].Entry, latest, commits, deliveries, readings)
		d.Verifications = append(d.Verifications, iv)
	}
	for _, it := range every {
		audited := false
		for _, ev := range it.Evidence {
			audited = audited || ev.Kind == "audit" && !standardRE.MatchString(ev.Ref)
		}
		e, ok := implicitOf(latest[it.ID].Entry, latest, audited)
		if !ok {
			continue
		}
		iv := ItemView{ID: e.ID, Kind: KindVerification, Title: e.Title, Standards: e.Standards, Work: []string{}, Commits: []string{}, Refs: []string{},
			Verifies: e.Verifies, How: e.How, After: e.After, Implicit: true}
		iv.State = rt.checkState(ctx, e, latest, commits, deliveries, readings)
		d.Verifications = append(d.Verifications, iv)
	}
	sort.Slice(done, func(i, j int) bool { return latestEvidence(done[i]).After(latestEvidence(done[j])) })
	d.Done.Count = len(done)
	d.Done.every = append([]ItemView{}, done...)
	if len(done) > recentDone {
		done = done[:recentDone]
	}
	d.Done.Recent = append(d.Done.Recent, done...)
	total.finish()
	d.Rollup = *total
	for i, g := range d.Goals {
		r := byGoal[g.ID]
		if r == nil {
			r = newRollup()
		}
		if r.InRounds == nil {
			r.InRounds, r.Backlog = &Split{}, &GoalBacklog{IDs: []string{}}
		}
		r.finish()
		d.Goals[i].Rollup = r
	}
	d.Rounds, d.Candidates = rounds(line, latest, every, d.ComputedAt)
	d.Verifying = verifyingOf(every, latest)
	rt.include(ctx, d.Rounds, latest, commits, readings)
	d.CurrentRound, d.Notices = currentRound(d.Rounds)
	d.Backlog = backlogOf(every, latest)
	d.Scorecard = rt.scorecard(ctx, line, d.Standards, latest)
	for i, r := range d.Rounds {
		if r.Archived != "" {
			d.Rounds[i].ArchivedSaid = saidOf(all[r.ID], archivedKey)
		}
		if r.ExpectedClose != nil {
			d.Rounds[i].ExpectedCloseSaid = saidOf(all[r.ID], func(e Entry) string { return timeKey(e.ExpectedClose) })
		}
	}
	d.Liveness = rt.liveness(ctx, line, latest)
	return d
}

// Doing is a line's newest open item: what the line is on now.
type Doing struct {
	ID        string    `json:"id"`
	Title     string    `json:"title"`
	UpdatedAt time.Time `json:"updated_at"`
	// Open is how many of the line's items are open (the coordination
	// line's team watch says an idle team's opener how many remain).
	Open int `json:"open"`
}

// Doing is line's open item (not done, decided, dropped or handed out; notes
// do not count) whose latest version is the newest, or nil when it has none
// or no entries. Open is the line's page's own judgement, from the same
// evidence. For other domains in process (the workforce's doing column).
func (rt Routes) Doing(ctx context.Context, line string) (*Doing, error) {
	ctx = withPageMemo(ctx)
	latest, all, commits, err := rt.load(ctx)
	if err != nil {
		return nil, err
	}
	return rt.doing(ctx, line, latest, all, commits), nil
}

// Doings is Doing for each of lines from one read of the ledger, the lines'
// pages computed side by side (details). A line with no open item maps to
// nil. For a page of many lines (the workforce), where Doing per line would
// read the whole ledger once per line.
func (rt Routes) Doings(ctx context.Context, lines []string) (map[string]*Doing, error) {
	ctx = withPageMemo(ctx)
	latest, all, commits, err := rt.load(ctx)
	if err != nil {
		return nil, err
	}
	return rt.doings(ctx, lines, latest, all, commits), nil
}

func (rt Routes) doings(ctx context.Context, lines []string, latest map[string]Version, all map[string][]Version, commits []Commit) map[string]*Doing {
	out := make(map[string]*Doing, len(lines))
	for i, d := range rt.details(ctx, lines, latest, all, commits) {
		out[lines[i]] = doingOf(d, latest)
	}
	return out
}

func (rt Routes) doing(ctx context.Context, line string, latest map[string]Version, all map[string][]Version, commits []Commit) *Doing {
	return doingOf(rt.detail(ctx, line, latest, all, commits), latest)
}

func doingOf(d LineDetail, latest map[string]Version) *Doing {
	var out *Doing
	open := 0
	for _, it := range d.Items {
		v, ok := latest[it.ID]
		if !ok || it.Kind != KindItem {
			continue
		}
		open++
		if out == nil || v.At.After(out.UpdatedAt) {
			out = &Doing{ID: it.ID, Title: it.Title, UpdatedAt: v.At}
		}
	}
	if out != nil {
		out.Open = open
	}
	return out
}

// linesAtOnce bounds how many lines' evidence is read at the same time.
const linesAtOnce = 8

// details computes the lines' pages side by side: each line's evidence
// (audit conclusions, readings, liveness) is read on its own, so the page of
// all lines takes about as long as its slowest line, not the sum. The order
// is names'.
func (rt Routes) details(ctx context.Context, names []string, latest map[string]Version, all map[string][]Version, commits []Commit) []LineDetail {
	out := make([]LineDetail, len(names))
	sem := make(chan struct{}, linesAtOnce)
	var wg sync.WaitGroup
	for i, line := range names {
		wg.Add(1)
		sem <- struct{}{}
		go func(i int, line string) {
			defer func() { <-sem; wg.Done() }()
			defer safego.Recover("ledger.lines")
			out[i] = rt.detail(ctx, line, latest, all, commits)
		}(i, line)
	}
	wg.Wait()
	return out
}

func latestEvidence(iv ItemView) time.Time {
	var t time.Time
	for _, e := range iv.Evidence {
		if e.At.After(t) {
			t = e.At
		}
	}
	return t
}

// deliveredItems is every line's delivered items by id, as the pages read
// them.
func deliveredItems(details []LineDetail) map[string]bool {
	out := map[string]bool{}
	for _, d := range details {
		for _, iv := range append(append([]ItemView{}, d.Items...), d.Done.every...) {
			if iv.Kind == KindItem && iv.Delivery != nil && iv.Delivery.Delivered {
				out[iv.ID] = true
			}
		}
	}
	return out
}

// partlyUnfixed names a line's verifications (implicit <item>/V included,
// archived ones left out) concluded 部分 whose fixed_by is not all
// delivered (or names nothing), ordered by id.
func partlyUnfixed(d LineDetail, delivered map[string]bool) []string {
	out := []string{}
	for _, iv := range d.Verifications {
		c := iv.Check
		if c == nil || iv.Archived != "" || c.State != CheckShort || !slices.Contains(c.ShortOf, "concluded "+auditPartly) {
			continue
		}
		fixed := len(c.FixedBy) > 0
		for _, id := range c.FixedBy {
			fixed = fixed && delivered[id]
		}
		if !fixed {
			out = append(out, iv.ID)
		}
	}
	sort.Slice(out, func(i, j int) bool { return idLess(out[i], out[j]) })
	return out
}

// HandleLines is GET /ledger/lines.
func (rt Routes) HandleLines(w http.ResponseWriter, r *http.Request) {
	r = rt.withReadingWait(r)
	ctx, st := withSteps(r.Context())
	r = r.WithContext(ctx)
	defer st.log("lines")
	latest, all, commits, err := rt.load(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	names := lines(latest)
	details := rt.details(r.Context(), names, latest, all, commits)
	st.done("details")
	debt := rt.readDebt(r.Context())
	st.done("debt")
	out := []LineView{}
	sum := newRollup()
	acc := Acceptance{}
	delivered := deliveredItems(details)
	for i, line := range names {
		d := details[i]
		lv := LineView{ID: line, Goal: d.Goal, CurrentRound: d.CurrentRound, Backlog: d.Backlog, Scorecard: d.Scorecard, Notices: d.Notices, Done: d.Done.Count, Liveness: d.Liveness, Headline: headline(d), Rollup: d.Rollup, Debt: debt.count(line),
			Counts: map[string]int{StateOK: 0, StateWarn: 0, StateFail: 0, StatePending: 0, StateUnknown: 0, StateInfo: 0, StateBoundary: 0}, Acceptance: newAcceptance()}
		for _, it := range d.Done.every {
			lv.Acceptance.add(it)
		}
		lv.Acceptance.PartlyUnfixedIDs = partlyUnfixed(d, delivered)
		lv.Acceptance.PartlyUnfixed = len(lv.Acceptance.PartlyUnfixedIDs)
		for _, it := range d.Items {
			lv.Acceptance.add(it)
			lv.Counts[it.Status]++
			lv.Items++
			if it.Status == StateUnknown {
				lv.Unmeasured++
			}
			for _, ev := range it.Evidence {
				if lv.LastEvidenceAt == nil || ev.At.After(*lv.LastEvidenceAt) {
					at := ev.At
					lv.LastEvidenceAt = &at
				}
			}
		}
		for _, v := range latest {
			if v.Line == line && v.At.After(lv.LastWriteAt) {
				lv.LastWriteAt = v.At
			}
		}
		if lv.LastReviewAt = lastReview(line, latest, all); lv.LastReviewAt != nil {
			days := int(rt.now().Sub(*lv.LastReviewAt).Hours() / 24)
			lv.ReviewAgeDays = &days
		}
		sum.merge(d.Rollup)
		acc.merge(lv.Acceptance)
		out = append(out, lv)
	}
	sum.finish()
	st.done("lines")
	defer st.done("answer")
	rt.Host.JSON(w, http.StatusOK, map[string]any{"lines": out, "rollup": sum, "acceptance": acc, "observing": observingOf(details, latest), "owner_waits": ownerWaits(details, latest), "computed_at": time.Now().UTC(), "window": rt.Evidence.Window, "window_days": rt.Evidence.WindowDays,
		"daily": daily("", daysParam(r), rt.now(), latest, all, commits), "structure": structure(latest, all, rt.now())})
}

// HandleLine is GET /ledger/lines/{line}.
func (rt Routes) HandleLine(w http.ResponseWriter, r *http.Request) {
	r = rt.withReadingWait(r)
	ctx, st := withSteps(r.Context())
	r = r.WithContext(ctx)
	defer st.log("line")
	line := chi.URLParam(r, "line")
	latest, all, commits, err := rt.load(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	d := rt.detail(r.Context(), line, latest, all, commits)
	st.done("detail")
	if len(d.Goals)+len(d.Standards)+len(d.Items)+d.Done.Count+len(d.Decided)+len(d.HandedOut)+len(d.HandedIn)+d.Moved.Count == 0 {
		rt.Host.JSON(w, http.StatusNotFound, map[string]string{"error": "not_found", "message": "no entries for line " + line})
		return
	}
	d.Daily = daily(line, daysParam(r), rt.now(), latest, all, commits)
	st.done("daily")
	d.Debt = rt.readDebt(r.Context()).count(line)
	st.done("debt")
	var tasks []TaskLetter
	if rt.Evidence.Tasks != nil {
		// Not read: the flows go without them.
		tasks, _ = rt.Evidence.Tasks(r.Context(), line)
	}
	st.done("tasks")
	setFlows(&d, latest, structure(latest, all, rt.now()), tasks, rt.now())
	// ?parent= named a goal; goals are gone (5-approvals/I41) and it is
	// ignored: the page is the whole line.
	if q := strings.TrimSpace(r.URL.Query().Get("done")); q != "" {
		d.Done.All = doneIn(d.Done.every, q)
	}
	// ?fold=true leaves out what is archived or past (get_ledger asks for it
	// by default); the page stays whole without it (the Console's plan page
	// reads past rounds).
	if boolParam(r, "fold") {
		d = folded(d, latest)
	}
	// ?undelivered=true keeps in items only what is not delivered, done
	// items included (one the audit accepted with no commit live is done and
	// not delivered); what waits only on verification reads under verifying
	// and the overview's observing (m_01M96HPAW6WDC5NQF9M3ZWVPHP).
	if boolParam(r, "undelivered") {
		d.Items = undelivered(append(append([]ItemView{}, d.Items...), d.Done.every...))
	}
	rt.Host.JSON(w, http.StatusOK, d)
}

// undelivered keeps the items whose delivery is not delivered, notes left
// out.
func undelivered(items []ItemView) []ItemView {
	out := []ItemView{}
	for _, iv := range items {
		if iv.Kind == KindItem && (iv.Delivery == nil || !iv.Delivery.Delivered) {
			out = append(out, iv)
		}
	}
	return out
}

// doneIn is the done items ?done= asks for: all of them, or those that were
// in one round (named now or in an earlier stay).
func doneIn(every []ItemView, q string) []ItemView {
	out := []ItemView{}
	for _, iv := range every {
		in := q == "all" || iv.Round == q
		for _, st := range iv.Rounds {
			in = in || st.Round == q
		}
		if in {
			out = append(out, iv)
		}
	}
	return out
}

// HandleEntry is GET /ledger/entry?id=: an entry's versions, newest last.
func (rt Routes) HandleEntry(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	vs, err := History(r.Context(), rt.Host.DB(), id)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if len(vs) == 0 {
		rt.Host.JSON(w, http.StatusNotFound, map[string]string{"error": "not_found", "message": "no entry " + id})
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"id": id, "versions": vs})
}

// HandlePut is PUT /ledger/entry: the writer's line's entry, as its next
// version. A line writes only its own entries; nothing here writes a state.
// wall: ledger.own-line law: LAW-5 四 guards: one line writing another line's entries, which would make a ledger say what its line did not revoke: never reviewed: 2026-12-02
func (rt Routes) HandlePut(w http.ResponseWriter, r *http.Request) {
	var raw json.RawMessage
	if !rt.Host.Decode(w, r, &raw) {
		return
	}
	latest, err := Read(r.Context(), rt.Host.DB())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	e, err := putEntry(raw, latest)
	if err == nil {
		err = lateDeliveredBy(e, latest, rt.deliveredRow(r.Context(), e.ID))
	}
	if err != nil {
		rt.Host.JSON(w, http.StatusBadRequest, map[string]string{"error": "bad_request", "message": err.Error()})
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	v, err := Write(r.Context(), rt.Host.DB(), rt.Seats, who, e)
	if errors.Is(err, ErrNotYours) {
		wallrefusal.Mark(r.Context(), "ledger.own-line")
		rt.Host.JSON(w, http.StatusForbidden, map[string]string{"error": "forbidden", "message": err.Error()})
		return
	}
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, struct {
		Version
		Hints []string `json:"hints,omitempty"`
	}{v, append(hints(e, latest), rt.takenWorkHints(r.Context(), e, latest)...)})
}

// lateDeliveredBy refuses delivered_by ids added to an item already
// delivered: they would take it back to not delivered until they deliver,
// as more added after delivery does not (5-approvals/I42; PROD 2026-12-06
// 21:15 CT, 10-cockpit/I44 delivered, then delivered_by 11-station/I76 not
// yet delivered: R6 read 5 of 13 instead of 6). Work found after delivery
// is a new item. row is the item's recorded delivery, nil when none.
func lateDeliveredBy(e Entry, latest map[string]Version, row *Delivery) error {
	prev, ok := latest[e.ID]
	if !ok || e.Kind != KindItem || row == nil || !row.Delivered {
		return nil
	}
	var added []string
	for _, id := range e.DeliveredBy {
		if !slices.Contains(prev.DeliveredBy, id) {
			added = append(added, id)
		}
	}
	if len(added) == 0 {
		return nil
	}
	at := ""
	if row.DeliveredAt != nil {
		at = " at " + row.DeliveredAt.UTC().Format(time.RFC3339)
	}
	return fmt.Errorf("%s was delivered%s: delivered_by %s added now would take it back to not delivered. Write the remaining work as a new item (next free id %s) and leave this one closed",
		e.ID, at, strings.Join(added, ", "), nextFree(e.ID, latest))
}

// takenWorkHints say, on a new item's first version, which of its Work ids
// commits already carry (5-approvals/I47; 11-station/I89 took a Work id of
// an earlier platform change and read delivered the moment it was written,
// never reaching Backlog). Commits are read only then: other writes pay
// nothing.
func (rt Routes) takenWorkHints(ctx context.Context, e Entry, latest map[string]Version) []string {
	if e.Kind != KindItem || len(e.Work) == 0 || e.Dropped != "" || e.HandedTo != nil || rt.Evidence.Commits == nil {
		return nil
	}
	if _, seen := latest[e.ID]; seen {
		return nil
	}
	commits, err := rt.Evidence.Commits(ctx)
	if err != nil {
		return nil
	}
	return takenWork(e.Work, commits)
}

// takenWork is the hint for the Work ids commits already carry, with how
// many carry each; none when no commit carries one.
func takenWork(work []string, commits []Commit) []string {
	n := map[string]int{}
	for _, c := range commits {
		for _, w := range c.Work {
			if slices.Contains(work, w) {
				n[w]++
			}
		}
	}
	var said []string
	for _, w := range work {
		if n[w] > 0 {
			said = append(said, fmt.Sprintf("%s (%d)", w, n[w]))
		}
	}
	if len(said) == 0 {
		return nil
	}
	return []string{"Work ids commits already carry: " + strings.Join(said, ", ") + "; those commits count for this new item, which reads delivered once they are live: if it is new work, give it its own Work id"}
}

// putEntry reads a PUT body. The entry sent replaces the newest version
// whole: a field left out is cleared. With "merge": true the fields sent
// replace only themselves on the newest version of the same id (a field sent
// as null is cleared); there must be one. Unknown fields are refused.
func putEntry(raw json.RawMessage, latest map[string]Version) (Entry, error) {
	var body struct {
		Entry
		Merge bool `json:"merge"`
	}
	strict := func(b []byte, v any) error {
		dec := json.NewDecoder(bytes.NewReader(b))
		dec.DisallowUnknownFields()
		return dec.Decode(v)
	}
	if err := strict(raw, &body); err != nil {
		return Entry{}, fmt.Errorf("body: %w", err)
	}
	if !body.Merge {
		// A whole write to an id that already holds another entry replaced
		// it silently (2026-12-05: 10-cockpit/S1 and S2 of G1 rewritten as
		// G2's, and 5-approvals/D1 as a new decision): a whole write that
		// changes the title of an existing id is refused, with the next free
		// id; edits of an entry go with merge. A write without the parent
		// the entry had clears it (5-approvals/I41); one with a parent is
		// refused by check.
		if prev, ok := latest[body.ID]; ok && prev.Title != body.Title {
			return Entry{}, fmt.Errorf("%s already holds %q: a whole write would replace it. To change that entry send merge true with the fields to change; for a new entry the next free id is %s",
				body.ID, prev.Title, nextFree(body.ID, latest))
		}
		return body.Entry, nil
	}
	prev, ok := latest[body.ID]
	if !ok {
		return Entry{}, fmt.Errorf("merge: no entry %s to merge into", body.ID)
	}
	var sent map[string]json.RawMessage
	if err := json.Unmarshal(raw, &sent); err != nil {
		return Entry{}, fmt.Errorf("body: %w", err)
	}
	delete(sent, "merge")
	base, err := json.Marshal(prev.Entry)
	if err != nil {
		return Entry{}, err
	}
	var merged map[string]json.RawMessage
	if err := json.Unmarshal(base, &merged); err != nil {
		return Entry{}, err
	}
	// A merge carries the newest version's fields but those its kind no
	// longer takes (fields.go), such as an old parent or a round's goals
	// and standards (5-approvals/I41): reads ignore them, so they are left
	// behind unless the writer sends them, and then the write refuses them.
	kind := prev.Kind
	if k, ok := sent["kind"]; ok {
		_ = json.Unmarshal(k, &kind)
	}
	for k := range merged {
		if _, isSent := sent[k]; !isSent && !takes(kind, k) {
			delete(merged, k)
		}
	}
	for k, v := range sent {
		if string(v) == "null" {
			delete(merged, k)
			continue
		}
		merged[k] = v
	}
	out, err := json.Marshal(merged)
	if err != nil {
		return Entry{}, err
	}
	var e Entry
	if err := strict(out, &e); err != nil {
		return Entry{}, fmt.Errorf("merge: %w", err)
	}
	return e, nil
}

// include reads each round's includes as their own lines read them (state,
// the standards gate, delivered_by) and counts them in the round's rollup.
// A name that holds no item reads unknown; a dropped one is listed, not
// counted. An item of the round's line that moved to another line while in
// the round is included as the item it moved to, and an included item that
// moved is read where it went (5-approvals/I43).
func (rt Routes) include(ctx context.Context, rs []RoundView, latest map[string]Version, commits []Commit, readings map[string]*ReadingView) {
	for i := range rs {
		v, ok := latest[rs[i].ID]
		if !ok {
			continue
		}
		names := append([]string{}, v.Includes...)
		names = append(names, movedOutOf(rs[i].ID, v.Line, latest)...)
		if len(names) == 0 {
			continue
		}
		for _, id := range names {
			if to, ok := resolveMoved(id, latest); ok {
				id = to
			}
			it, ok := latest[id]
			if !ok || it.Kind != KindItem || it.MovedTo != "" {
				rs[i].Included = append(rs[i].Included, IncludedItem{ID: id, Status: StateUnknown, Reason: "no such item"})
				continue
			}
			if it.Dropped != "" {
				rs[i].Included = append(rs[i].Included, IncludedItem{ID: id, Line: it.Line, Title: it.Title, Status: StateInfo, Reason: "dropped: " + it.Dropped})
				continue
			}
			st := rt.state(ctx, it.Entry, commits)
			if len(it.DeliveredBy) > 0 && !it.away() {
				rt.follow(ctx, &st, it.Entry, latest, commits)
			}
			rt.verify(ctx, &st, it.Standards, latest, readings)
			rs[i].Included = append(rs[i].Included, IncludedItem{ID: id, Line: it.Line, Title: it.Title, Status: st.Status, Reason: st.Reason,
				Delivery: st.Delivery, Verification: st.Verification})
			rs[i].Rollup.add(ItemView{ID: id, Kind: KindItem, State: st, MeasuredBy: measuredBy(it.Entry, latest)})
		}
		rs[i].Rollup.finish()
		rs[i].ReadyToClose = rs[i].Rollup.readyToClose()
	}
}

// nextFree is one past the highest id of the same line and letter, so a new
// entry never takes a number below ones already given out.
func nextFree(id string, latest map[string]Version) string {
	i := strings.LastIndex(id, "/")
	if i < 0 || i+2 > len(id) {
		return id
	}
	prefix := id[:i+2]
	top := 0
	for k := range latest {
		if n, err := strconv.Atoi(strings.TrimPrefix(k, prefix)); err == nil && strings.HasPrefix(k, prefix) && n > top {
			top = n
		}
	}
	return fmt.Sprintf("%s%d", prefix, top+1)
}

// cardMention is a waiting_on that names an approval card (#865) or a
// question (q_…).
var cardMention = regexp.MustCompile(`#[0-9]+|\bq_[0-9a-f]{6,}`)

// hints are what a written item lacks for its page to place it: said in the
// receipt, never refused (a probe, LAW-17 六). latest is the ledger as it
// stood before the write.
func hints(e Entry, latest map[string]Version) []string {
	if e.Dropped != "" || e.away() {
		return nil
	}
	switch e.Kind {
	case KindStandard:
		if e.Reading == nil && strings.TrimSpace(e.Measure) == "" {
			return []string{"nothing says how it is measured: bind a reading, or say in measure how; for an effect, say how long it is watched (verify_after)"}
		}
		return nil
	case KindRound:
		if _, seen := latest[e.ID]; seen {
			return nil
		}
		return startHints(e, latest)
	case KindItem:
	default:
		return nil
	}
	var out []string
	if by := measuredBy(e, latest); by == MeasuredByNone {
		out = append(out, "nothing measures its landing: name the Work trailer id its commits carry, cite a standard bound to a reading, or say in measure how it is measured (reads measured_by self)")
	}
	if len(e.Work) == 0 && len(e.Commits) == 0 && strings.TrimSpace(e.Measure) != "" {
		out = append(out, "measured by its own word only: the item reads unmeasured until it names a Work id, commits or a standard with a reading")
	}
	if sh := sharedWork(e, latest); len(sh) > 0 {
		out = append(out, "Work ids another item of the line also names: "+strings.Join(sh, ", ")+"; every commit carrying them counts for both: give each item its own id, or list its commits")
	}
	if e.WaitingOn != "" && e.Wait == nil {
		out = append(out, "waiting_on without wait: it never turns warn; give wait {what, since, max_minutes, escalate_to}")
	}
	if e.Request == "" && cardMention.MatchString(e.WaitingOn) {
		out = append(out, "waiting_on names a card or question: put it in request (approval:<n> or question:<n>) so a decision ends the wait")
	}
	if e.Wait != nil && e.Wait.MaxMinutes <= 0 {
		out = append(out, "wait without max_minutes: it never turns warn")
	}
	if len(e.Standards) > 0 && !verifiedBy(e.ID, latest) {
		out = append(out, "what is checked after delivery goes in a verification: kind verification, verifies ["+e.ID+"], how reading (with these standards), audit or self, after <n>h|<n>d")
	}
	return out
}

// verifiedBy says whether a verification in the ledger verifies the item.
func verifiedBy(id string, latest map[string]Version) bool {
	for _, v := range latest {
		if v.Kind != KindVerification {
			continue
		}
		for _, x := range v.Verifies {
			// One that verifies the item this one moved from verifies it (5-approvals/I43).
			if to, ok := resolveMoved(x, latest); x == id || ok && to == id {
				return true
			}
		}
	}
	return false
}

// startHints say, on a round's first version, what it still lacks to be
// driven: items in it.
func startHints(e Entry, latest map[string]Version) []string {
	var out []string
	items := 0
	for _, v := range latest {
		if v.Kind == KindItem && v.Round == e.ID && v.Dropped == "" {
			items++
		}
	}
	if items == 0 {
		out = append(out, "no item names this round yet: put its items in with round "+e.ID)
	}
	return append(out, "how: Skill line-owner-loop")
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func firstAt(vs []Version) time.Time {
	if len(vs) == 0 {
		return time.Time{}
	}
	return vs[0].At
}

// versionAt is the version of a standard that was newest at t (0: none yet).
func versionAt(vs []Version, t time.Time) int {
	seen := 0
	for _, v := range vs {
		if !v.At.After(t) {
			seen = v.Version
		}
	}
	return seen
}

// idLess orders ids by kind letter, then number.
func idLess(a, b string) bool {
	ka, na := split(a)
	kb, nb := split(b)
	if ka != kb {
		return ka < kb
	}
	return na < nb
}

func split(id string) (string, int) {
	i := strings.LastIndex(id, "/")
	if i < 0 || i+1 >= len(id) {
		return id, 0
	}
	n := 0
	for _, c := range id[i+2:] {
		n = n*10 + int(c-'0')
	}
	return id[i+1 : i+2], n
}
