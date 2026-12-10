package ledger

import (
	"context"
	"fmt"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"
)

// The states a read gives an item, the world's seven words.
const (
	StateOK       = "ok"
	StateWarn     = "warn"
	StateFail     = "fail"
	StatePending  = "pending"
	StateUnknown  = "unknown"
	StateInfo     = "info"
	StateBoundary = "boundary"
)

// Commit is one commit as the evidence of an item: the Work ids its trailer
// names, whether it is on main and whether a PROD release carried it.
type Commit struct {
	Repo   string
	SHA    string
	At     time.Time
	Work   []string
	Landed bool
	// MainUnread: not found on main, but lineage read main only in part;
	// such a commit reads unknown, not "not on main".
	MainUnread bool
	ChangeID   string
	// LandedSHA is the main commit carrying this change when SHA is not on main.
	LandedSHA string
	ProdAt    time.Time // zero: no PROD release carried it
	// StgAt is the first STG release that carried it; zero when none did
	// or, with StgUnread, when its repository's STG is not read.
	StgAt time.Time
	// StgUnread marks a commit of a repository no STG release record
	// carries (engine, infra manifests: Argo syncs them).
	StgUnread bool
	// AppliedAt is when an apply_manifest run of this commit's plan
	// succeeded: how a manifest that no release carries takes effect.
	AppliedAt time.Time
	ApplyRun  string
	Subject   string
	// Session is the thread that made the commit, as its trailer says.
	Session string `json:",omitempty"`
	// NoRelease marks a landed commit no release carries (ReleaseStepOf
	// StepNone): it takes effect once on main, so it counts as live.
	NoRelease bool
	// ReachUnknown marks a landed commit whose PROD reach cannot be read:
	// what PROD runs of its repository is not known (GitopsReach rule 3).
	// It is neither live nor "not on PROD"; an item whose only commits not
	// live are such reads unknown.
	ReachUnknown bool
}

// Verdict is the newest audit conclusion about an item.
type Verdict struct {
	Verdict string
	At      time.Time
	Ref     string // the conclusion's artifact
}

// Evidence is what a read computes the states from.
type Evidence struct {
	// Commits are the commits the lineage keeps (its window), each with the
	// Work ids it names.
	Commits func(ctx context.Context) ([]Commit, error)
	// Audit is the newest audit conclusion about an item, ok false when none.
	Audit func(ctx context.Context, item string) (Verdict, bool, error)
	// Window says how far back Commits reaches, for the reason of an item
	// with no commit; WindowDays is the same reach in days.
	Window     string
	WindowDays int
	// Reading is the number a standard's reading names, ok false when the
	// platform cannot give it now.
	Reading func(ctx context.Context, r ReadingRef) (float64, bool, error)
	// ReadingBefore says, for a reading, when the day ended whose value
	// Reading gives (at) and the value over the day before it (prev, nil
	// when the platform cannot give it): a scorecard row's at and previous
	// (5-approvals/I41). Nil: neither is given.
	ReadingBefore func(ctx context.Context, r ReadingRef) (at time.Time, prev *ReadingPoint, err error)
	// Live is what the platform's own records say of a line's thread.
	Live func(ctx context.Context, line string) (Liveness, error)
	// Tasks are the task letters to or from a line's thread that name a
	// Work id (nil: not read); what is open and judged is coordination's
	// reading.
	Tasks func(ctx context.Context, line string) ([]TaskLetter, error)
	// Request is the state of the approval card or question an item names
	// (kind "approval" or "question", ref its number or id); found false when
	// there is none.
	Request func(ctx context.Context, kind, ref string) (RequestState, bool, error)
	// ReleaseStep says whether a commit on main takes effect by a release
	// (StepRelease, StepPlatformImage) or at landing (StepNone), from the paths it changes
	// (nil: every commit is read as released).
	ReleaseStep func(ctx context.Context, repo, sha string) (string, error)
	// Now is the clock (nil: time.Now).
	Now func() time.Time
	// Raw is the commits before the gitops reach with the apply runs it
	// reads, and Reach the reach: Commits is Raw with Reach applied. Both are
	// optional; a snapshot keeps them so another build applies its own reach
	// to the same reads (snapshot.go).
	Raw   func(ctx context.Context) ([]Commit, []ManifestApply, error)
	Reach func() *GitopsReach
}

// TaskLetter is a task letter as an item's flow reads it: Work the Work id
// it names, Open while its receiver has not delivered it, Judged once its
// sender gave a verdict. Own marks one the line's own thread is to deliver.
type TaskLetter struct {
	ID, From, To, Work  string
	At                  time.Time
	ReadAt, DeliveredAt *time.Time
	Open, Judged, Own   bool
}

// RequestState is an approval card's or a question's state as an item's
// wait reads it: Open while it still waits on a decision.
type RequestState struct {
	Number int       `json:"number,omitempty"`
	Status string    `json:"status"`
	Open   bool      `json:"open"`
	At     time.Time `json:"at,omitempty"`
}

// Liveness is whether a line is alive, from the platform's own records: its
// thread's last commit, its last read of its mailbox, its last status, its
// last ledger write. Lamp is ok within six hours of the newest, warn within a
// day, fail after; unread mail left a day also warns. Nobody has to ask.
type Liveness struct {
	Thread         string     `json:"thread,omitempty"`
	LastCommitAt   *time.Time `json:"last_commit_at"`
	LastMailReadAt *time.Time `json:"last_mail_read_at"`
	LastStatusAt   *time.Time `json:"last_status_at"`
	LastLedgerAt   *time.Time `json:"last_ledger_at"`
	Unread         int        `json:"unread"`
	Lamp           string     `json:"lamp"`
	Reason         string     `json:"reason"`
}

// The lamp's thresholds.
const (
	liveOK   = 6 * time.Hour
	liveWarn = 24 * time.Hour
)

func (l *Liveness) judge(now time.Time) {
	var newest *time.Time
	for _, t := range []*time.Time{l.LastCommitAt, l.LastMailReadAt, l.LastStatusAt, l.LastLedgerAt} {
		if t != nil && (newest == nil || t.After(*newest)) {
			newest = t
		}
	}
	switch {
	case newest == nil:
		l.Lamp, l.Reason = StateUnknown, "no commit, mail read, status or ledger write on record"
		return
	case now.Sub(*newest) <= liveOK:
		l.Lamp, l.Reason = StateOK, "active "+now.Sub(*newest).Round(time.Minute).String()+" ago"
	case now.Sub(*newest) <= liveWarn:
		l.Lamp, l.Reason = StateWarn, "quiet for "+now.Sub(*newest).Round(time.Minute).String()
	default:
		l.Lamp, l.Reason = StateFail, "quiet for "+now.Sub(*newest).Round(time.Hour).String()
	}
	if l.Unread > 0 && (l.LastMailReadAt == nil || now.Sub(*l.LastMailReadAt) > liveWarn) && l.Lamp == StateOK {
		l.Lamp, l.Reason = StateWarn, fmt.Sprintf("%d letters unread and mail not read for a day", l.Unread)
	}
}

// EvidenceRef is one piece of an item's evidence on the page.
type EvidenceRef struct {
	Kind string    `json:"kind"` // commit, audit, approval or question
	Ref  string    `json:"ref"`
	At   time.Time `json:"at,omitzero"` // left out when no record gives it
	Note string    `json:"note,omitempty"`
}

// State is an item's computed state.
type State struct {
	// Check is a verification's state (kind verification only).
	Check    *CheckView    `json:"check,omitempty"`
	Status   string        `json:"status"`
	Reason   string        `json:"status_reason"`
	Evidence []EvidenceRef `json:"evidence"`
	// Until is when a wait runs out (its since plus max_minutes), for a page
	// to show in its own time zone.
	Until *time.Time `json:"until,omitempty"`
	// LastCommitAt is the time of the newest of the item's commits on main
	// (superseded ones left out), nil when none is: a page compares it with
	// when the wait was written to flag a wait that work went past
	// (10-cockpit/I24).
	LastCommitAt *time.Time `json:"last_commit_at,omitempty"`
	// Progress is how many of the item's commits are live, nil when it
	// names none the lineage keeps (unmeasured).
	Progress *Progress `json:"progress"`
	// Unread is set when what decides the state was not read on this page:
	// the commit lineage still being built after a restart, or a commit's
	// release step not back yet. Such an item is not counted open, and a
	// past round does not count it left open (PROD 2026-12-05: after each
	// platform release a line read 0 done for a minute and a past round
	// read "0 of 11 done when it closed").
	Unread bool `json:"unread,omitempty"`
	// CountsUnread is set when the item reads delivered by the delivery the
	// platform recorded (or by its parts) while its commits were not all read
	// on this page: its delivery stands, but its status and Progress are not
	// this read's, so a rollup's commits_done and items_done fall short for
	// it. PROD 2026-12-08: 10-cockpit's commits_done read 567 to 622 across
	// release snapshots while a direct read gave 647, items_unread 0
	// (3-4-verify-release-ci's release.drift probe).
	CountsUnread bool `json:"counts_unread,omitempty"`
	// ShippedAt is when the item's last commit went live (on PROD, applied,
	// or on main with no release step), computed once all of them are; nil
	// until then.
	ShippedAt *time.Time `json:"shipped_at,omitempty"`
	// AcceptedAt is when the audit concluded 达到 on the item itself: its
	// delivery was judged against its measure. Absent while no such
	// conclusion is newest; shipped with no AcceptedAt is shipped, not yet
	// accepted.
	AcceptedAt *time.Time `json:"accepted_at,omitempty"`
	// Delivery is whether the item is delivered, from its commits alone
	// (and the items that deliver it, and more): no standard, reading,
	// audit conclusion or wait moves it. Items only. Verification is what
	// is checked after delivery, apart: neither moves the other
	// (m_01M96HPAW6WDC5NQF9M3ZWVPHP).
	Delivery     *Delivery     `json:"delivery,omitempty"`
	Verification *Verification `json:"verification,omitempty"`
	// mine are the item's own commits the delivery was read from (excluded
	// ones left out), for keepDelivered.
	mine []Commit
}

// Delivery is an item's delivery: Delivered when every commit it names is
// live (on PROD, applied, or on main with no release step), every item that
// delivers it is delivered, and the line has not said more is to come;
// DeliveredAt is when the last of them went live. Once delivered it stays
// delivered, DeliveredAt that first moment (delivered.go). Why says what is
// missing while it is not delivered.
type Delivery struct {
	Delivered   bool       `json:"delivered"`
	DeliveredAt *time.Time `json:"delivered_at,omitempty"`
	Why         string     `json:"why,omitempty"`
	// InFlight counts, on a delivered item, its commits not live now: later
	// commits with its Work id (delivered.go). Zero when none.
	InFlight int `json:"in_flight,omitempty"`
	// Stages counts the item's commits not live by how far each got; nil
	// when every one is live.
	Stages *Stages `json:"stages,omitempty"`
}

// Verification is what is checked once an item is delivered: the readings
// of the standards it cites that are bound to a reading or dated, and the
// audit's conclusion on the item. State is one of the Verify* words;
// VerifyDue is when a short reading is judged: the earliest, among the short
// standards it cites, of the delivery plus the standard's verify_after, or
// the standard's expected_by when it has no verify_after. ShortOf says what
// falls short. It never moves the item's status (5-approvals/I31).
type Verification struct {
	State     string     `json:"state"`
	VerifyDue *time.Time `json:"verify_due,omitempty"`
	ShortOf   []string   `json:"short_of,omitempty"`
}

// Verification states.
const (
	// VerifyNone: nothing is checked after delivery (no dated or read
	// standard, no audit conclusion).
	VerifyNone = "none"
	// VerifyWaitingDelivery: something is to be checked, and the item is not
	// delivered yet.
	VerifyWaitingDelivery = "waiting_delivery"
	// VerifyVerifying: delivered, a reading is short, before its due.
	VerifyVerifying = "verifying"
	// VerifyOverdue: delivered, a reading is still short past its due.
	VerifyOverdue = "overdue"
	// VerifyMet: delivered, every reading meets its target, and the audit has
	// not concluded on the item.
	VerifyMet = "met"
	// VerifyAccepted: the audit concluded 达到 on the item.
	VerifyAccepted = "accepted"
	// VerifyShort: the audit concluded 部分 or 没达到 on the item.
	VerifyShort = "short"
)

// deliveryOf is an item's delivery from its own commits (excluded ones left
// out): mine its commits, live how many are live, shipped when the last went
// live.
func deliveryOf(e Entry, mine []Commit, live int, shipped time.Time) *Delivery {
	switch {
	case len(mine) == 0 && len(e.Work) == 0 && len(e.Commits) == 0:
		return &Delivery{Why: "no commit measures it: the item names no Work id or commit"}
	case len(mine) == 0:
		return &Delivery{Why: fmt.Sprintf("no commit names %v in the lineage's window yet", e.Work)}
	case live < len(mine):
		st := stagesOf(mine)
		return &Delivery{Why: fmt.Sprintf("%d of %d commits live: %s", live, len(mine), st.words()), Stages: st}
	case e.More:
		return &Delivery{Why: fmt.Sprintf("all %d commits live; more to come (more)", len(mine))}
	}
	at := shipped.UTC()
	return &Delivery{Delivered: true, DeliveredAt: &at}
}

// verifyAfter parses a standard's verify_after, <n>h or <n>d.
func verifyAfter(s string) (time.Duration, bool) {
	if len(s) < 2 || len(s) > 5 {
		return 0, false
	}
	n, err := strconv.Atoi(s[:len(s)-1])
	if err != nil || n < 1 || n > 9999 || s[0] == '0' || s[0] == '+' {
		return 0, false
	}
	switch s[len(s)-1] {
	case 'h':
		return time.Duration(n) * time.Hour, true
	case 'd':
		return time.Duration(n) * 24 * time.Hour, true
	}
	return 0, false
}

// verifyState is the item's Verification.State, "" when it has none.
func (st State) verifyState() string {
	if st.Verification == nil {
		return ""
	}
	return st.Verification.State
}

// verifyDue is the item's Verification.VerifyDue, nil when it has none.
func (st State) verifyDue() *time.Time {
	if st.Verification == nil {
		return nil
	}
	return st.Verification.VerifyDue
}

// Progress counts an item's commits: Done of Total are on PROD or applied
// by apply_manifest (unit commits_on_prod covers both).
type Progress struct {
	Done  int    `json:"done"`
	Total int    `json:"total"`
	Unit  string `json:"unit"`
}

// UnitCommitsOnProd is the unit of an item's Progress.
const UnitCommitsOnProd = "commits_on_prod"

// Audit verdicts as the audit writes them (audit.conclusion/v1).
const (
	auditReached = "达到"
	auditPartly  = "部分"
	auditMissed  = "没达到"
)

// stateOf computes one item's state from the commits and the audit at now.
func stateOf(e Entry, commits []Commit, v Verdict, audited bool, now time.Time) State {
	st := State{Evidence: []EvidenceRef{}}
	switch {
	case e.Kind == KindNote:
		st.Status, st.Reason = StateInfo, "a note: it makes no commit"
		return st
	case e.Kind == KindDecided:
		st.Status, st.Reason = StateInfo, "weighed and not done"
		if e.Revisit != "" {
			st.Reason += "; revisit: " + e.Revisit
		}
		return st
	case e.HandedTo != nil:
		st.Status, st.Reason = StateInfo, "handed to "+e.HandedTo.Line
		return st
	case e.MovedTo != "":
		st.Status, st.Reason = StateInfo, "moved to "+e.MovedTo
		return st
	case e.Dropped != "":
		st.Status, st.Reason = StateInfo, "dropped: "+e.Dropped
		return st
	}
	var mine []Commit
	for _, c := range commits {
		if names(e, c) {
			mine = append(mine, c)
		}
	}
	sort.Slice(mine, func(i, j int) bool { return mine[i].At.After(mine[j].At) })
	excluded := supersededNotes(e, mine)
	for _, c := range mine {
		note := "not on main"
		switch {
		case !c.ProdAt.IsZero():
			note = "on PROD"
		case !c.AppliedAt.IsZero():
			note = "applied by " + c.ApplyRun
		case c.Landed && c.NoRelease:
			note = noteNoRelease
		case c.Landed && c.ReachUnknown:
			note = "on main; what PROD runs of " + c.Repo + " is not read"
		case c.Landed && !c.StgAt.IsZero():
			note = noteOnSTGNotOnPRD
		case c.Landed:
			note = noteOnMainNotOnPRD
		case c.MainUnread:
			note = "main read only in part; not found in what was read"
		}
		if reason := excluded[c.Repo+"@"+c.SHA]; reason != "" {
			note = reason
		}
		st.Evidence = append(st.Evidence, EvidenceRef{Kind: "commit", Ref: c.Repo + "@" + c.SHA, At: c.At, Note: note})
	}
	// A commit the item names that the lineage holds none of (another
	// repository written, a wrong sha, or older than the window) counts for
	// nothing; it is listed so the line sees it (10-cockpit/I100, 12-06:
	// bifrost-ui@ written for bifrost-platform commits). Only when the
	// lineage was read: an unread one holds no commit at all.
	if len(commits) > 0 {
		for _, ref := range e.Commits {
			if !slices.ContainsFunc(mine, func(c Commit) bool { return matchesCommit(ref, c) }) {
				st.Evidence = append(st.Evidence, EvidenceRef{Kind: "commit", Ref: ref, Note: noteNamedNotFound})
			}
		}
	}
	mine = slices.DeleteFunc(mine, func(c Commit) bool { return excluded[c.Repo+"@"+c.SHA] != "" })
	for _, c := range mine { // newest first
		if c.Landed || !c.ProdAt.IsZero() {
			at := c.At.UTC()
			st.LastCommitAt = &at
			break
		}
	}
	live, landedOnly := 0, false
	var shipped time.Time
	for _, c := range mine {
		var at time.Time
		switch {
		case !c.ProdAt.IsZero() || !c.AppliedAt.IsZero():
			live++
			at = c.ProdAt
			if c.AppliedAt.After(at) {
				at = c.AppliedAt
			}
		case c.Landed && c.NoRelease:
			live++
			landedOnly = true
			at = c.At
		}
		if at.After(shipped) {
			shipped = at
		}
	}
	if len(mine) > 0 && live == len(mine) {
		at := shipped.UTC()
		st.ShippedAt = &at
	}
	liveWord := "on PROD or applied"
	if landedOnly {
		liveWord = "on PROD, applied, or on main with no release step"
	}
	if len(mine) > 0 {
		st.Progress = &Progress{Done: live, Total: len(mine), Unit: UnitCommitsOnProd}
	}
	if e.Kind == KindItem {
		st.Delivery = deliveryOf(e, mine, live, shipped)
		st.mine = mine
	}
	if audited {
		st.Evidence = append([]EvidenceRef{{Kind: "audit", Ref: v.Ref, At: v.At, Note: v.Verdict}}, st.Evidence...)
		if v.Verdict == auditReached {
			at := v.At.UTC()
			st.AcceptedAt = &at
		}
		switch v.Verdict {
		case auditMissed:
			st.Status, st.Reason = StateFail, "the audit concluded 没达到"
			return st
		case auditPartly:
			st.Status, st.Reason = StateWarn, "the audit concluded 部分"
			return st
		}
	}
	// An archived item is put away: its last wait rings for no one
	// (12-audit/I23, archived 12-07, read overdue on 12-08).
	if w := e.Wait; w != nil && e.Archived == "" {
		until := w.Since.Add(time.Duration(w.MaxMinutes) * time.Minute).UTC()
		st.Until = &until
		if now.After(until) {
			st.Status, st.Reason = StateWarn, fmt.Sprintf("waited on %s past %s; call %s", w.What, until.UTC().Format(time.RFC3339), w.EscalateTo)
		} else {
			st.Status, st.Reason = StateBoundary, fmt.Sprintf("waits on %s until %s", w.What, until.UTC().Format(time.RFC3339))
		}
		return st
	}
	if e.WaitingOn != "" {
		st.Status, st.Reason = StateBoundary, "waits on "+e.WaitingOn
		return st
	}
	if len(mine) == 0 {
		if audited && v.Verdict == auditReached {
			st.Status, st.Reason = StateOK, "the audit concluded 达到"
			return st
		}
		st.Status = StateUnknown
		if len(e.Work) == 0 {
			st.Reason = "unmeasured: the item names no Work id"
		} else {
			st.Reason = fmt.Sprintf("unmeasured: no commit names %v in the lineage's window (window_days)", e.Work)
		}
		return st
	}
	unknownReach := 0
	for _, c := range mine {
		if c.ProdAt.IsZero() && c.AppliedAt.IsZero() && !(c.Landed && c.NoRelease) && (c.Landed && c.ReachUnknown || !c.Landed && c.MainUnread) {
			unknownReach++
		}
	}
	if live < len(mine) && live+unknownReach == len(mine) {
		st.Status, st.Reason = StateUnknown, fmt.Sprintf("%d of %d commits %s; for the other %d, what PROD runs of their repository, or whether main has them (main read only in part), is not read", live, len(mine), liveWord, unknownReach)
		return st
	}
	if live < len(mine) {
		st.Status, st.Reason = StatePending, fmt.Sprintf("%d of %d commits %s", live, len(mine), liveWord)
		return st
	}
	if e.More {
		st.Status, st.Reason = StatePending, fmt.Sprintf("all %d commits %s; more to come (more)", len(mine), liveWord)
		return st
	}
	st.Status, st.Reason = StateOK, fmt.Sprintf("all %d commits %s", len(mine), liveWord)
	if audited && v.Verdict == auditReached {
		st.Reason += "; the audit concluded 达到"
	}
	return st
}

// names is whether an item counts a commit as its evidence: the commit names
// one of the item's Work ids, or the item names the commit (repo@sha prefix).
func names(e Entry, c Commit) bool {
	for _, w := range c.Work {
		if slices.Contains(e.Work, w) {
			return true
		}
	}
	for _, ref := range e.Commits {
		if matchesCommit(ref, c) {
			return true
		}
	}
	return false
}

// supersededNotes keeps excluded commits visible as evidence. Automatic
// matches are scoped to the same repository and to commits this item names;
// a branch's inferred landing is not itself a replacement on main.
func supersededNotes(e Entry, mine []Commit) map[string]string {
	notes := map[string]string{}
	for _, c := range mine {
		for _, ref := range e.Superseded {
			left, right, ok := strings.Cut(ref, "=")
			if ok && matchesCommit(left, c) {
				note := "abandoned"
				if right != "" {
					note = "superseded by " + right
				}
				notes[c.Repo+"@"+c.SHA] = note
				break
			}
		}
	}
	landed := map[string]string{}
	for _, c := range mine {
		ref := c.Repo + "@" + c.SHA
		if c.ChangeID != "" && onMain(c) && notes[ref] == "" {
			key := c.Repo + "@" + c.ChangeID
			if landed[key] == "" {
				landed[key] = ref
			}
		}
	}
	for _, c := range mine {
		ref := c.Repo + "@" + c.SHA
		if replacement := landed[c.Repo+"@"+c.ChangeID]; !onMain(c) && replacement != "" && notes[ref] == "" {
			notes[ref] = "superseded by " + replacement
		}
	}
	return notes
}

func onMain(c Commit) bool {
	return c.Landed && (c.LandedSHA == "" || c.LandedSHA == c.SHA)
}

func matchesCommit(ref string, c Commit) bool {
	repo, sha, ok := strings.Cut(ref, "@")
	return ok && sha != "" && repo == c.Repo && strings.HasPrefix(c.SHA, sha)
}
