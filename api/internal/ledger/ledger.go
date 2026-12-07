// Package ledger keeps each line's ledger in the system: the standards it is
// measured by (its scorecard), its rounds and the items it works on, each
// under a fixed id, so the Owner reads every line on one page, any agent
// reads and writes through the same door, and another line cites a standard
// by its id. An item is in a round, in the line's Backlog, or dropped; a
// round is its line's. A goal is a standalone entry of its line (5-approvals/I45):
// open, archived or dropped, nothing hangs under it, and no item, standard
// or round names one; the parent and goals fields stay in the stored history
// (5-approvals/I41) and a new write refuses them.
//
// An entry is one ledger_entry_written event per version on the stream
// ledger:<line>; the newest version of an id is the entry. Only a thread that
// sits the line writes its entries. An entry's state is never written: a read
// computes it from the commits whose Work trailer names the item's work and
// from the audit's conclusions about the item (state.go).
package ledger

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"reflect"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// EventType is the event of one version of one entry.
const EventType = "ledger_entry_written"

// maxWaitOn is the most items or seats a wait may name in On.
const maxWaitOn = 20

// The kinds of entry, and the letter of each in an id.
const (
	// KindGoal is a goal of its line, standalone (5-approvals/I45).
	KindGoal     = "goal"
	KindStandard = "standard"
	KindItem     = "item"
	KindNote     = "note"
	// KindDecided is an item weighed and not done: Text says why, Revisit
	// when to weigh it again. It is not owed and is not counted.
	KindDecided = "decided"
	// KindRound is a round of the line's work: what it covers (Text, the
	// items in it), when it was planned to start, started and ended, and what
	// decided it. Its state (past, current, scheduled) is computed, never
	// written; a line has at most one current round (rounds.go).
	KindRound = "round"
)

var kindLetter = map[string]string{KindGoal: "G", KindStandard: "S", KindItem: "I", KindNote: "N", KindDecided: "D", KindRound: "R", KindVerification: "V"}

var (
	lineRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	// workRE is one Work id, the same token the lineage keeps from a Work
	// trailer (TD-391, W-31, LANE-CI, d5-ledger-measure).
	workRE = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`)
	// commitRE is repo@sha: a repository of the lineage and 7 to 40 hex.
	itemRE   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}/I[1-9][0-9]{0,4}$`)
	commitRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}@[0-9a-f]{7,40}$`)
)

// Entry is one entry as a line writes it. ID is <line>/<letter><n>.
type Entry struct {
	ID    string `json:"id"`
	Line  string `json:"line"`
	Kind  string `json:"kind"`
	Title string `json:"title"`
	// Text is the entry's description; for a standard, its wording.
	Text string `json:"text,omitempty"`
	// Measure is how a standard is measured.
	Measure string `json:"measure,omitempty"`
	// Parent was the goal an entry served. It is decoded from the stored
	// history only: a new write refuses it (5-approvals/I41) and reads ignore
	// it.
	Parent string `json:"parent,omitempty"`
	// Standards are the ids of the standards an item answers to (any line's),
	// a label that feeds no rollup; a verification's standards are the ones
	// it reads. A round names none.
	Standards []string `json:"standards,omitempty"`
	// Work names the Work trailer ids whose commits are the item's evidence.
	Work []string `json:"work,omitempty"`
	// Commits names commits (repo@sha) that are the item's evidence besides
	// those its Work ids find: commits made without the item's trailer.
	Commits []string `json:"commits,omitempty"`
	// Superseded maps repo@sha to its replacement, repo@sha=repo@sha.
	// An empty replacement abandons it; Text must explain why.
	Superseded []string `json:"superseded,omitempty"`
	// Dropped says why an item is no longer pursued; the item then reads info
	// and is listed with the decided ones, not as open.
	Dropped string `json:"dropped,omitempty"`
	// WaitingOn says whom or what the item waits on (another line, the Owner).
	WaitingOn string `json:"waiting_on,omitempty"`
	// Request is the approval card or question an item waits on,
	// "approval:<number or id>" or "question:<number or id>": while it is
	// open the item reads boundary, and once it is decided or expired the
	// item no longer waits, whatever waiting_on says.
	Request string `json:"request,omitempty"`
	// Refs are links or artifact ids hung on the entry.
	Refs []string `json:"refs,omitempty"`
	// DeliveredBy names the items, of any line, that deliver this item (a
	// plan other lines carry out): their states and commits are read as the
	// item's own, one level deep.
	DeliveredBy []string `json:"delivered_by,omitempty"`
	// More says the item has work to come beyond the commits it names: while
	// set it does not read ok from its commits reaching PROD; the line clears
	// it when the item is done.
	More bool `json:"more,omitempty"`
	// Wait is what an item waits on, in the four parts of a seat's status
	// wait; past since+max_minutes the item reads warn.
	Wait *Wait `json:"wait,omitempty"`
	// HandedTo is the line an item was handed to; that line's page lists it
	// as handed in.
	HandedTo *Handed `json:"handed_to,omitempty"`
	// Reading binds a standard to a number the platform computes.
	Reading *ReadingRef `json:"reading,omitempty"`
	// Revisit says when a decided item is weighed again.
	Revisit string `json:"revisit,omitempty"`
	// Round is the round of the line an item is in now (<line>/R<n>). Where
	// it was before, and how it left each round, is read from its versions.
	Round string `json:"round,omitempty"`
	// Goals were the goals a round was measured against: decoded from the
	// stored history only, refused on a new write and ignored on reads
	// (5-approvals/I41).
	Goals []string `json:"goals,omitempty"`
	// Includes names other lines' items a round takes in (a project led by
	// one line, done by others): each stays in its own line's ledger and is
	// counted in the round from its state there.
	Includes []string `json:"includes,omitempty"`
	// PlannedStart, Started and Ended are a round's times: Started without
	// Ended is the current round.
	PlannedStart *time.Time `json:"planned_start,omitempty"`
	Started      *time.Time `json:"started,omitempty"`
	Ended        *time.Time `json:"ended,omitempty"`
	// DecidedBy names what decided a round (an owner_said message id, a
	// decision card).
	DecidedBy string `json:"decided_by,omitempty"`
	// ExpectedClose is when a round's line expects to close it: the line's
	// own word, read back with who wrote it and when (10-cockpit/I24).
	ExpectedClose *time.Time `json:"expected_close,omitempty"`
	// ExpectedBy is when a standard's line expects it met, its own word as
	// ExpectedClose is; DeferredTo names the round (<line>/R<n>) a standard
	// was put off to, read in the standard_states of every other round that
	// names it (10-cockpit/I24).
	ExpectedBy *time.Time `json:"expected_by,omitempty"`
	DeferredTo string     `json:"deferred_to,omitempty"`
	// VerifyAfter on a standard is how long after an item citing it ships
	// the reading is judged (<n>h or <n>d, the line's own word): the item's
	// verify_due is its shipped_at plus this.
	VerifyAfter string `json:"verify_after,omitempty"`
	// Archived on a goal, standard, round or item is why it was put away:
	// a line's page then leaves it out by default and counts it under
	// archived; nothing is deleted and every count and percent reads it as
	// before. Empty takes it back (m_01M966KBDBQS6PRDH5QX56KYSC).
	Archived string `json:"archived,omitempty"`
	// Verifies, How, After, Owner and FixedBy belong to a verification
	// (verification.go): what it checks, how, how long after delivery, who
	// checks, and which items make up a short result.
	Verifies []string `json:"verifies,omitempty"`
	How      string   `json:"how,omitempty"`
	After    string   `json:"after,omitempty"`
	Owner    string   `json:"owner,omitempty"`
	FixedBy  []string `json:"fixed_by,omitempty"`
	// NotedIn on a goal is the round of its line it was noted in, a label
	// of where it came from; SupersededBy another goal of its line that
	// replaces it (5-approvals/I45).
	NotedIn      string `json:"noted_in,omitempty"`
	SupersededBy string `json:"superseded_by,omitempty"`
	// MovedTo on an item is the item of another line it moved to
	// (5-approvals/I43): its line's page then leaves it out of every count
	// and lists it under moved, and a reference to it (delivered_by, a
	// round's includes, a verification's verifies) reads the item it moved
	// to (resolveMoved). Empty takes it back.
	MovedTo string `json:"moved_to,omitempty"`
}

// away says an item went to another line, handed over or moved: its own
// line's page counts it nowhere.
func (e Entry) away() bool { return e.HandedTo != nil || e.MovedTo != "" }

// Wait is what an item waits on: what, since when, at most how long, and
// whom to call when that passes.
type Wait struct {
	What       string    `json:"what"`
	Since      time.Time `json:"since"`
	MaxMinutes int       `json:"max_minutes"`
	EscalateTo string    `json:"escalate_to"`
	// On names what the wait is on, so the ledger can join waits into a
	// graph: items (<line>/I<n>, of any line) or seat ids (a line id, or
	// owner). Optional; a wait without it is on its What alone.
	On []string `json:"on,omitempty"`
}

// Handed is the line an item went to and when.
type Handed struct {
	Line string    `json:"line"`
	At   time.Time `json:"at"`
}

// ReadingRef names a number the platform computes for a standard: its
// source (approvals or evaluation), its name, the target it is held to, and
// which way is better: "lower" (the default: at most the target) or "higher"
// (at least the target). Labels pick one row of a reading that has a row per
// label set (ci_success_ratio by pipeline); without labels the row that has
// none is read.
type ReadingRef struct {
	Source string            `json:"source"`
	Name   string            `json:"name"`
	Target float64           `json:"target"`
	Better string            `json:"better,omitempty"`
	Labels map[string]string `json:"labels,omitempty"`
	Unit   string            `json:"unit,omitempty"`
}

// Met says whether v meets the target in the reading's better direction.
func (r ReadingRef) Met(v float64) bool {
	if r.Better == "higher" {
		return v >= r.Target
	}
	return v <= r.Target
}

// Version is an entry as stored: its version, who wrote it and when.
type Version struct {
	Entry
	Version int       `json:"version"`
	By      string    `json:"by"`
	At      time.Time `json:"at"`
}

// ErrNotYours refuses a write by a writer that does not sit the line.
var ErrNotYours = errors.New("ledger: only a thread that sits the line writes its entries")

// Seats answers the lines an actor sits (seat ids of the roster).
type Seats func(actor string) []string

// RosterSeat is one roster row as far as the ledgers' writers read it.
type RosterSeat struct{ Seat, Thread, Kind, WorksFor, Ended string }

// WritableLines answers the lines an actor writes the ledger of: the seats
// its thread sits, and for a temporary visit the line it works for
// (works_for; 10-cockpit standard 7), until the row is ended. Each version's
// by still names the visitor.
func WritableLines(seats []RosterSeat, actorID string) []string {
	var out []string
	for _, st := range seats {
		if st.Thread == "" || st.Thread != actorID || st.Ended != "" {
			continue
		}
		out = append(out, st.Seat)
		if st.Kind == "temporary" && st.WorksFor != "" {
			out = append(out, st.WorksFor)
		}
	}
	return out
}

// TaskWritableLines adds to WritableLines the lines whose open tasks the
// actor carries out: senders are the threads that sent the open tasks it
// executes (coordination's OpenTasksExecutedBy), and each sender's own seats
// (not a visit's works_for) become writable while the task stays open. A
// desk's executor has a new thread each run and no roster row
// (5-approvals/I11), so this is how it updates the plan of the line it works
// for; the version's by still names the executor.
func TaskWritableLines(seats []RosterSeat, actorID string, senders []string) []string {
	out := WritableLines(seats, actorID)
	for _, from := range senders {
		for _, st := range seats {
			if st.Thread != "" && st.Thread == from && st.Ended == "" && !slices.Contains(out, st.Seat) {
				out = append(out, st.Seat)
			}
		}
	}
	return out
}

// requestRE is an item's request: an approval card or a question, by
// number or id.
var requestRE = regexp.MustCompile(`^(approval|question):[A-Za-z0-9_-]{1,64}$`)

func (e Entry) check() error {
	if !lineRE.MatchString(e.Line) {
		return eventlog.Invalid("line %q is not a seat id", e.Line)
	}
	letter, ok := kindLetter[e.Kind]
	if !ok {
		return eventlog.Invalid("kind is goal, standard, item, note, decided, round or verification")
	}
	if !regexp.MustCompile(`^` + regexp.QuoteMeta(e.Line) + `/` + letter + `[1-9][0-9]{0,4}$`).MatchString(e.ID) {
		return eventlog.Invalid("id of a %s of %s is %s/%s<n>", e.Kind, e.Line, e.Line, letter)
	}
	if strings.TrimSpace(e.Title) == "" || len(e.Title) > 300 || len(e.Text) > 4000 || len(e.Measure) > 1000 || len(e.WaitingOn) > 300 || len(e.Dropped) > 300 {
		return eventlog.Invalid("title is 1 to 300 bytes; text up to 4000, measure 1000, waiting_on and dropped 300")
	}
	if err := e.checkFields(); err != nil {
		return err
	}
	for _, c := range e.Commits {
		if !commitRE.MatchString(c) {
			return eventlog.Invalid("commit %q is repo@sha (7 to 40 lowercase hex)", c)
		}
	}
	for _, ref := range e.Superseded {
		left, right, ok := strings.Cut(ref, "=")
		if !ok || !commitRE.MatchString(left) || right != "" && !commitRE.MatchString(right) {
			return eventlog.Invalid("superseded %q is repo@sha=repo@sha (7 to 40 lowercase hex), or repo@sha= to abandon it", ref)
		}
		if right == "" && strings.TrimSpace(e.Text) == "" {
			return eventlog.Invalid("superseded %q abandons a commit: text must explain why", ref)
		}
	}
	for _, w := range e.Work {
		if !workRE.MatchString(w) || strings.EqualFold(w, "unassigned") {
			return eventlog.Invalid("work %q is not one Work id as a Work trailer names it (TD-n, W-n, LANE-name or a branch-like token; not unassigned)", w)
		}
	}
	for _, d := range e.DeliveredBy {
		if !itemRE.MatchString(d) || d == e.ID {
			return eventlog.Invalid("delivered_by names other items, <line>/I<n>")
		}
	}
	if e.Request != "" && !requestRE.MatchString(e.Request) {
		return eventlog.Invalid("request is approval:<number or id> or question:<number or id>")
	}
	if w := e.Wait; w != nil && (strings.TrimSpace(w.What) == "" || w.Since.IsZero() || w.MaxMinutes < 1 || w.MaxMinutes > 43200 || strings.TrimSpace(w.EscalateTo) == "") {
		return eventlog.Invalid("wait is {what, since, max_minutes 1..43200, escalate_to}")
	}
	if w := e.Wait; w != nil {
		if len(w.On) > maxWaitOn {
			return eventlog.Invalid("wait.on names at most %d items or seats", maxWaitOn)
		}
		for _, o := range w.On {
			if !itemRE.MatchString(o) && !lineRE.MatchString(o) || o == e.ID {
				return eventlog.Invalid("wait.on names items (<line>/I<n>, not the item itself) or seat ids (a line id, or owner); %q is neither", o)
			}
		}
	}
	if h := e.HandedTo; h != nil && (!lineRE.MatchString(h.Line) || h.At.IsZero()) {
		return eventlog.Invalid("handed_to is {line: a seat id, at}")
	}
	if r := e.Reading; r != nil && (r.Source != "approvals" && r.Source != "evaluation" || strings.TrimSpace(r.Name) == "" ||
		math.IsNaN(r.Target) || math.IsInf(r.Target, 0) || r.Better != "" && r.Better != "higher" && r.Better != "lower" || !labelsOK(r.Labels)) {
		return eventlog.Invalid("reading is {source: approvals or evaluation, name, target: a finite number, better: higher or lower, labels: at most 8 non-empty name/value pairs}")
	}
	if len(e.Archived) > 300 {
		return eventlog.Invalid("archived says why in up to 300 bytes")
	}
	if e.MovedTo != "" && (!itemRE.MatchString(e.MovedTo) || strings.HasPrefix(e.MovedTo, e.Line+"/")) {
		return eventlog.Invalid("moved_to names the item of another line this one moved to, <line>/I<n>")
	}
	if e.SupersededBy != "" && e.SupersededBy == e.ID {
		return eventlog.Invalid("superseded_by names another goal of %s, not the goal itself", e.Line)
	}
	if err := e.checkRound(); err != nil {
		return err
	}
	if err := e.checkVerification(); err != nil {
		return err
	}
	if len(e.Goals) > 20 || len(e.Includes) > 50 || len(e.Work) > 20 || len(e.Standards) > 20 || len(e.Refs) > 20 || len(e.Commits) > 20 || len(e.DeliveredBy) > 20 || len(e.Superseded) > 20 {
		return eventlog.Invalid("at most 20 work ids, commits, standards, refs, delivered_by and superseded; 50 includes")
	}
	return nil
}

func (e Entry) body() map[string]any {
	b := map[string]any{"id": e.ID, "line": e.Line, "kind": e.Kind, "title": e.Title}
	put := func(k, v string) {
		if v != "" {
			b[k] = v
		}
	}
	list := func(k string, v []string) {
		if len(v) > 0 {
			out := make([]any, len(v))
			for i, s := range v {
				out[i] = s
			}
			b[k] = out
		}
	}
	put("text", e.Text)
	put("measure", e.Measure)
	put("parent", e.Parent)
	put("waiting_on", e.WaitingOn)
	put("request", e.Request)
	list("standards", e.Standards)
	list("work", e.Work)
	list("commits", e.Commits)
	list("superseded", e.Superseded)
	put("dropped", e.Dropped)
	list("refs", e.Refs)
	list("delivered_by", e.DeliveredBy)
	if e.More {
		b["more"] = true
	}
	put("revisit", e.Revisit)
	put("round", e.Round)
	list("goals", e.Goals)
	list("includes", e.Includes)
	put("decided_by", e.DecidedBy)
	stamp := func(k string, t *time.Time) {
		if t != nil {
			b[k] = t.UTC().Format(time.RFC3339)
		}
	}
	stamp("planned_start", e.PlannedStart)
	stamp("started", e.Started)
	stamp("ended", e.Ended)
	stamp("expected_close", e.ExpectedClose)
	stamp("expected_by", e.ExpectedBy)
	put("deferred_to", e.DeferredTo)
	put("verify_after", e.VerifyAfter)
	put("archived", e.Archived)
	list("verifies", e.Verifies)
	put("how", e.How)
	put("after", e.After)
	put("owner", e.Owner)
	list("fixed_by", e.FixedBy)
	put("noted_in", e.NotedIn)
	put("superseded_by", e.SupersededBy)
	put("moved_to", e.MovedTo)
	if w := e.Wait; w != nil {
		wb := map[string]any{"what": w.What, "since": w.Since.UTC().Format(time.RFC3339), "max_minutes": w.MaxMinutes, "escalate_to": w.EscalateTo}
		if len(w.On) > 0 {
			wb["on"] = w.On
		}
		b["wait"] = wb
	}
	if h := e.HandedTo; h != nil {
		b["handed_to"] = map[string]any{"line": h.Line, "at": h.At.UTC().Format(time.RFC3339)}
	}
	if r := e.Reading; r != nil {
		rb := map[string]any{"source": r.Source, "name": r.Name, "target": canonNumber(r.Target)}
		if r.Unit != "" {
			rb["unit"] = r.Unit
		}
		if r.Better != "" {
			rb["better"] = r.Better
		}
		if len(r.Labels) > 0 {
			lb := make(map[string]any, len(r.Labels))
			for k, v := range r.Labels {
				lb[k] = v
			}
			rb["labels"] = lb
		}
		b["reading"] = rb
	}
	return b
}

// canonNumber keeps a whole target an integer in the canonical body and
// writes any other as its shortest decimal string: canonical JSON takes no
// floats.
func canonNumber(f float64) any {
	if f == math.Trunc(f) && math.Abs(f) < 1<<53 {
		return int64(f)
	}
	return strconv.FormatFloat(f, 'g', -1, 64)
}

func labelsOK(l map[string]string) bool {
	if len(l) > 8 {
		return false
	}
	for k, v := range l {
		if strings.TrimSpace(k) == "" || strings.TrimSpace(v) == "" || len(k) > 64 || len(v) > 128 {
			return false
		}
	}
	return true
}

// lineOf is the entry's line: the one sent, or when none is sent the seat id
// its id starts with (<line>/<letter><n>), so a writer need not say it twice.
// check still refuses an id whose prefix is not the line.
func lineOf(e Entry) string {
	if e.Line != "" {
		return e.Line
	}
	if i := strings.LastIndex(e.ID, "/"); i > 0 {
		return e.ID[:i]
	}
	return ""
}

// Stream is a line's stream.
func Stream(line string) string { return "ledger:" + line }

// Write stores e as the next version of its id when the writer sits its line
// and it differs from the newest version; it answers the version stored.
func Write(ctx context.Context, db eventlog.DB, seats Seats, who actor.Writer, e Entry) (Version, error) {
	// Times are kept to the second, as the body stores them, so an entry sent
	// again as it was read is the same entry.
	if e.Wait != nil {
		w := *e.Wait
		w.Since = w.Since.UTC().Truncate(time.Second)
		e.Wait = &w
	}
	if e.HandedTo != nil {
		h := *e.HandedTo
		h.At = h.At.UTC().Truncate(time.Second)
		e.HandedTo = &h
	}
	for _, t := range []**time.Time{&e.PlannedStart, &e.Started, &e.Ended, &e.ExpectedClose, &e.ExpectedBy} {
		if *t != nil {
			s := (*t).UTC().Truncate(time.Second)
			*t = &s
		}
	}
	e.Line = lineOf(e)
	if err := e.check(); err != nil {
		return Version{}, err
	}
	if seats == nil || !slices.Contains(seats(who.Actor), e.Line) {
		return Version{}, fmt.Errorf("%w: %s does not sit %s", ErrNotYours, who.Actor, e.Line)
	}
	var out Version
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, who, true); err != nil {
			return err
		}
		var err error
		out, err = put(ctx, tx, who, e)
		return err
	})
	return out, err
}

// put stores a checked e as the next version of its id inside tx, under the
// line's stream lock, unless it is the same as the newest version; the
// writer is already ensured.
func put(ctx context.Context, tx pgx.Tx, who actor.Writer, e Entry) (Version, error) {
	if err := eventlog.LockStream(ctx, tx, Stream(e.Line)); err != nil {
		return Version{}, err
	}
	all, err := read(ctx, tx)
	if err != nil {
		return Version{}, err
	}
	if err := roundFits(e, all); err != nil {
		return Version{}, err
	}
	if err := refsFit(e, all); err != nil {
		return Version{}, err
	}
	prev, had := all[e.ID]
	if had && sameEntry(prev.Entry, e) {
		return prev, nil
	}
	v := 1
	if had {
		v = prev.Version + 1
	}
	b := e.body()
	b["version"] = v
	a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream(e.Line), Type: EventType, Actor: who.Actor, Body: b})
	if err != nil {
		return Version{}, err
	}
	return Version{Entry: e, Version: v, By: who.Actor, At: a.At}, nil
}

func sameEntry(a, b Entry) bool {
	return a.Kind == b.Kind && a.Title == b.Title && a.Text == b.Text && a.Measure == b.Measure && a.Parent == b.Parent &&
		a.WaitingOn == b.WaitingOn && a.Request == b.Request && slices.Equal(a.Standards, b.Standards) && slices.Equal(a.Work, b.Work) && slices.Equal(a.Refs, b.Refs) &&
		slices.Equal(a.Commits, b.Commits) && slices.Equal(a.Superseded, b.Superseded) && slices.Equal(a.DeliveredBy, b.DeliveredBy) && a.More == b.More && a.Dropped == b.Dropped && a.Revisit == b.Revisit && reflect.DeepEqual(a.Wait, b.Wait) && reflect.DeepEqual(a.HandedTo, b.HandedTo) && reflect.DeepEqual(a.Reading, b.Reading) &&
		a.Round == b.Round && slices.Equal(a.Goals, b.Goals) && slices.Equal(a.Includes, b.Includes) && a.DecidedBy == b.DecidedBy &&
		sameTime(a.PlannedStart, b.PlannedStart) && sameTime(a.Started, b.Started) && sameTime(a.Ended, b.Ended) &&
		sameTime(a.ExpectedClose, b.ExpectedClose) && sameTime(a.ExpectedBy, b.ExpectedBy) && a.DeferredTo == b.DeferredTo && a.VerifyAfter == b.VerifyAfter &&
		a.Archived == b.Archived && slices.Equal(a.Verifies, b.Verifies) && a.How == b.How && a.After == b.After && a.Owner == b.Owner &&
		slices.Equal(a.FixedBy, b.FixedBy) && a.NotedIn == b.NotedIn && a.SupersededBy == b.SupersededBy && a.MovedTo == b.MovedTo
}

func sameTime(a, b *time.Time) bool {
	return a == nil && b == nil || a != nil && b != nil && a.Equal(*b)
}

// Read answers every entry's newest version, by id.
func Read(ctx context.Context, db eventlog.DB) (map[string]Version, error) {
	var out map[string]Version
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		out, err = read(ctx, tx)
		return err
	})
	return out, err
}

// CitingItem is the item or decided entry, of any line, whose newest version
// names a plan node in its refs and is not dropped: how a plan step whose
// work moved to a line's ledger (an item) or was weighed and not done there
// (a decided entry) is claimed (LAW-18 一). Read inside the caller's
// transaction; ids in order, the first wins.
func CitingItem(ctx context.Context, tx pgx.Tx, node string) (string, bool, error) {
	latest, err := read(ctx, tx)
	if err != nil {
		return "", false, err
	}
	ids := make([]string, 0, len(latest))
	for id := range latest {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		v := latest[id]
		if (v.Kind == KindItem || v.Kind == KindDecided) && v.Dropped == "" && slices.Contains(v.Refs, node) {
			return id, true, nil
		}
	}
	return "", false, nil
}

// History answers every version of one entry, oldest first.
func History(ctx context.Context, db eventlog.DB, id string) ([]Version, error) {
	var out []Version
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, all, err := readAll(ctx, tx)
		out = all[id]
		return err
	})
	return out, err
}

func read(ctx context.Context, tx pgx.Tx) (map[string]Version, error) {
	latest, _, err := readAll(ctx, tx)
	return latest, err
}

// readAll answers every entry's newest version and every version of each,
// oldest first.
func readAll(ctx context.Context, tx pgx.Tx) (map[string]Version, map[string][]Version, error) {
	rows, err := eventlog.OfType(ctx, tx, EventType, time.Time{}, time.Now().Add(time.Hour))
	if err != nil {
		return nil, nil, err
	}
	latest, all := fold(rows)
	return latest, all, nil
}

// fold turns ledger rows, oldest first, into each entry's newest version and
// every version.
func fold(rows []eventlog.Row) (map[string]Version, map[string][]Version) {
	latest := map[string]Version{}
	all := map[string][]Version{}
	for _, r := range rows {
		v := fromRow(r)
		if v.ID != "" {
			latest[v.ID] = v // oldest first: the newest wins
			all[v.ID] = append(all[v.ID], v)
		}
	}
	return latest, all
}

func fromRow(r eventlog.Row) Version {
	str := func(k string) string { s, _ := r.Body[k].(string); return s }
	list := func(k string) []string {
		raw, _ := r.Body[k].([]any)
		out := make([]string, 0, len(raw))
		for _, x := range raw {
			if s, ok := x.(string); ok {
				out = append(out, s)
			}
		}
		if len(out) == 0 {
			return nil
		}
		return out
	}
	v := Version{By: r.Actor, At: r.At}
	v.Entry = Entry{ID: str("id"), Line: str("line"), Kind: str("kind"), Title: str("title"), Text: str("text"),
		Measure: str("measure"), Parent: str("parent"), WaitingOn: str("waiting_on"), Request: str("request"),
		Standards: list("standards"), Work: list("work"), Refs: list("refs"), Revisit: str("revisit"),
		Commits: list("commits"), Superseded: list("superseded"), Dropped: str("dropped"), DeliveredBy: list("delivered_by"),
		Round: str("round"), Goals: list("goals"), Includes: list("includes"), DecidedBy: str("decided_by")}
	stamp := func(k string) *time.Time {
		t, err := time.Parse(time.RFC3339, str(k))
		if err != nil {
			return nil
		}
		return &t
	}
	v.Entry.PlannedStart, v.Entry.Started, v.Entry.Ended = stamp("planned_start"), stamp("started"), stamp("ended")
	v.Entry.ExpectedClose, v.Entry.ExpectedBy, v.Entry.DeferredTo = stamp("expected_close"), stamp("expected_by"), str("deferred_to")
	v.Entry.VerifyAfter = str("verify_after")
	v.Entry.Archived = str("archived")
	v.Entry.NotedIn, v.Entry.SupersededBy = str("noted_in"), str("superseded_by")
	v.Entry.MovedTo = str("moved_to")
	v.Entry.Verifies, v.Entry.How, v.Entry.After, v.Entry.Owner, v.Entry.FixedBy = list("verifies"), str("how"), str("after"), str("owner"), list("fixed_by")
	v.Entry.More, _ = r.Body["more"].(bool)
	obj := func(k string) map[string]any { m, _ := r.Body[k].(map[string]any); return m }
	num := func(m map[string]any, k string) float64 {
		switch n := m[k].(type) {
		case int64:
			return float64(n)
		case float64:
			return n
		case int:
			return float64(n)
		case json.Number:
			f, _ := n.Float64()
			return f
		case string:
			f, _ := strconv.ParseFloat(n, 64)
			return f
		}
		return 0
	}
	at := func(m map[string]any, k string) time.Time {
		s, _ := m[k].(string)
		t, _ := time.Parse(time.RFC3339, s)
		return t
	}
	sv := func(m map[string]any, k string) string { s, _ := m[k].(string); return s }
	if w := obj("wait"); w != nil {
		v.Wait = &Wait{What: sv(w, "what"), Since: at(w, "since"), MaxMinutes: int(num(w, "max_minutes")), EscalateTo: sv(w, "escalate_to")}
		switch on := w["on"].(type) {
		case []string:
			v.Wait.On = append([]string(nil), on...)
		case []any:
			for _, o := range on {
				if s, ok := o.(string); ok {
					v.Wait.On = append(v.Wait.On, s)
				}
			}
		}
	}
	if h := obj("handed_to"); h != nil {
		v.HandedTo = &Handed{Line: sv(h, "line"), At: at(h, "at")}
	}
	if rd := obj("reading"); rd != nil {
		v.Reading = &ReadingRef{Source: sv(rd, "source"), Name: sv(rd, "name"), Target: num(rd, "target"), Better: sv(rd, "better"), Unit: sv(rd, "unit")}
		if lb, _ := rd["labels"].(map[string]any); len(lb) > 0 {
			v.Reading.Labels = make(map[string]string, len(lb))
			for k, x := range lb {
				v.Reading.Labels[k], _ = x.(string)
			}
		}
	}
	switch n := r.Body["version"].(type) {
	case int64:
		v.Version = int(n)
	case float64:
		v.Version = int(n)
	case int:
		v.Version = n
	}
	return v
}

// Lines are the lines that have entries, sorted.
func lines(all map[string]Version) []string {
	set := map[string]bool{}
	for _, v := range all {
		set[v.Line] = true
	}
	out := make([]string, 0, len(set))
	for l := range set {
		out = append(out, l)
	}
	sort.Strings(out)
	return out
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{EventType},
		Bodies: map[string][]eventlog.Field{EventType: {
			{Name: "id", Kind: eventlog.ID}, {Name: "line", Kind: eventlog.ID}, {Name: "kind", Kind: eventlog.Str},
			{Name: "title", Kind: eventlog.Str}, {Name: "version", Kind: eventlog.Int},
			{Name: "text", Kind: eventlog.Str, Optional: true}, {Name: "measure", Kind: eventlog.Str, Optional: true},
			{Name: "parent", Kind: eventlog.ID, Optional: true}, {Name: "waiting_on", Kind: eventlog.Str, Optional: true},
			{Name: "request", Kind: eventlog.Str, Optional: true},
			{Name: "standards", Kind: eventlog.IDs, Optional: true}, {Name: "work", Kind: eventlog.IDs, Optional: true},
			{Name: "refs", Kind: eventlog.IDs, Optional: true}, {Name: "commits", Kind: eventlog.IDs, Optional: true},
			{Name: "delivered_by", Kind: eventlog.IDs, Optional: true}, {Name: "more", Kind: eventlog.Bool, Optional: true},
			{Name: "superseded", Kind: eventlog.IDs, Optional: true},
			{Name: "dropped", Kind: eventlog.Str, Optional: true},
			{Name: "revisit", Kind: eventlog.Str, Optional: true}, {Name: "wait", Kind: eventlog.Any, Optional: true},
			{Name: "handed_to", Kind: eventlog.Any, Optional: true}, {Name: "reading", Kind: eventlog.Any, Optional: true},
			{Name: "round", Kind: eventlog.ID, Optional: true}, {Name: "goals", Kind: eventlog.IDs, Optional: true},
			{Name: "includes", Kind: eventlog.IDs, Optional: true},
			{Name: "decided_by", Kind: eventlog.Str, Optional: true}, {Name: "planned_start", Kind: eventlog.Str, Optional: true},
			{Name: "started", Kind: eventlog.Str, Optional: true}, {Name: "ended", Kind: eventlog.Str, Optional: true},
			{Name: "expected_close", Kind: eventlog.Str, Optional: true}, {Name: "expected_by", Kind: eventlog.Str, Optional: true},
			{Name: "deferred_to", Kind: eventlog.ID, Optional: true}, {Name: "verify_after", Kind: eventlog.Str, Optional: true},
			{Name: "archived", Kind: eventlog.Str, Optional: true},
			{Name: "verifies", Kind: eventlog.IDs, Optional: true}, {Name: "how", Kind: eventlog.Str, Optional: true},
			{Name: "after", Kind: eventlog.Str, Optional: true}, {Name: "owner", Kind: eventlog.ID, Optional: true},
			{Name: "fixed_by", Kind: eventlog.IDs, Optional: true},
			{Name: "noted_in", Kind: eventlog.ID, Optional: true}, {Name: "superseded_by", Kind: eventlog.ID, Optional: true},
			{Name: "moved_to", Kind: eventlog.ID, Optional: true},
		}},
	})
}
