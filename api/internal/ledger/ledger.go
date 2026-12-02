// Package ledger keeps each line's ledger in the system: its goals, the
// standards it is measured by and the items it works on, each under a fixed
// id, so the Owner reads every line on one page, any agent reads and writes
// through the same door, and another line cites a standard by its id.
//
// An entry is one ledger_entry_written event per version on the stream
// ledger:<line>; the newest version of an id is the entry. Only a thread that
// sits the line writes its entries. An entry's state is never written: a read
// computes it from the commits whose Work trailer names the item's work and
// from the audit's conclusions about the item (state.go).
package ledger

import (
	"context"
	"errors"
	"fmt"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// EventType is the event of one version of one entry.
const EventType = "ledger_entry_written"

// The kinds of entry, and the letter of each in an id.
const (
	KindGoal     = "goal"
	KindStandard = "standard"
	KindItem     = "item"
	KindNote     = "note"
)

var kindLetter = map[string]string{KindGoal: "G", KindStandard: "S", KindItem: "I", KindNote: "N"}

var (
	lineRE = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	workRE = regexp.MustCompile(`^(TD-[0-9]+|W-[0-9]+|LANE-[A-Za-z0-9][A-Za-z0-9-]{0,62})$`)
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
	// Parent is the goal an item or a standard serves.
	Parent string `json:"parent,omitempty"`
	// Standards are the ids of the standards an item answers to (any line's).
	Standards []string `json:"standards,omitempty"`
	// Work names the Work trailer ids whose commits are the item's evidence.
	Work []string `json:"work,omitempty"`
	// WaitingOn says whom or what the item waits on (another line, the Owner).
	WaitingOn string `json:"waiting_on,omitempty"`
	// Refs are links or artifact ids hung on the entry.
	Refs []string `json:"refs,omitempty"`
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

func (e Entry) check() error {
	if !lineRE.MatchString(e.Line) {
		return eventlog.Invalid("line %q is not a seat id", e.Line)
	}
	letter, ok := kindLetter[e.Kind]
	if !ok {
		return eventlog.Invalid("kind is goal, standard, item or note")
	}
	if !regexp.MustCompile(`^` + regexp.QuoteMeta(e.Line) + `/` + letter + `[1-9][0-9]{0,4}$`).MatchString(e.ID) {
		return eventlog.Invalid("id of a %s of %s is %s/%s<n>", e.Kind, e.Line, e.Line, letter)
	}
	if strings.TrimSpace(e.Title) == "" || len(e.Title) > 300 || len(e.Text) > 4000 || len(e.Measure) > 1000 || len(e.WaitingOn) > 300 {
		return eventlog.Invalid("title is 1 to 300 bytes; text up to 4000, measure 1000, waiting_on 300")
	}
	for _, w := range e.Work {
		if !workRE.MatchString(w) {
			return eventlog.Invalid("work %q is not TD-n, W-n or LANE-name", w)
		}
	}
	if len(e.Work) > 20 || len(e.Standards) > 20 || len(e.Refs) > 20 {
		return eventlog.Invalid("at most 20 work ids, standards and refs")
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
	list("standards", e.Standards)
	list("work", e.Work)
	list("refs", e.Refs)
	return b
}

// Stream is a line's stream.
func Stream(line string) string { return "ledger:" + line }

// Write stores e as the next version of its id when the writer sits its line
// and it differs from the newest version; it answers the version stored.
func Write(ctx context.Context, db eventlog.DB, seats Seats, who actor.Writer, e Entry) (Version, error) {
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
		if err := eventlog.LockStream(ctx, tx, Stream(e.Line)); err != nil {
			return err
		}
		all, err := read(ctx, tx)
		if err != nil {
			return err
		}
		prev, had := all[e.ID]
		if had && sameEntry(prev.Entry, e) {
			out = prev
			return nil
		}
		v := 1
		if had {
			v = prev.Version + 1
		}
		b := e.body()
		b["version"] = v
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream(e.Line), Type: EventType, Actor: who.Actor, Body: b})
		if err != nil {
			return err
		}
		out = Version{Entry: e, Version: v, By: who.Actor, At: a.At}
		return nil
	})
	return out, err
}

func sameEntry(a, b Entry) bool {
	return a.Kind == b.Kind && a.Title == b.Title && a.Text == b.Text && a.Measure == b.Measure && a.Parent == b.Parent &&
		a.WaitingOn == b.WaitingOn && slices.Equal(a.Standards, b.Standards) && slices.Equal(a.Work, b.Work) && slices.Equal(a.Refs, b.Refs)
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
	latest := map[string]Version{}
	all := map[string][]Version{}
	for _, r := range rows {
		v := fromRow(r)
		if v.ID != "" {
			latest[v.ID] = v // oldest first: the newest wins
			all[v.ID] = append(all[v.ID], v)
		}
	}
	return latest, all, nil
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
		Measure: str("measure"), Parent: str("parent"), WaitingOn: str("waiting_on"),
		Standards: list("standards"), Work: list("work"), Refs: list("refs")}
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
			{Name: "standards", Kind: eventlog.IDs, Optional: true}, {Name: "work", Kind: eventlog.IDs, Optional: true},
			{Name: "refs", Kind: eventlog.IDs, Optional: true},
		}},
	})
}
