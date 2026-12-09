// Package briefsizes keeps each user's choice of how large a brief widget is
// drawn (BRIEF-SPEC 5d, Owner 2026-12-08: every widget's size is the user's
// to set, kept, changeable at any time, the same for every block). A choice
// is a size band, never pixels: a narrow screen turns the same band into its
// own cells. The block registry's family is the default; a choice wins over
// it, and "default" takes the choice back.
//
// A change is one brief_size_set event on the stream brief:sizes:<actor>
// (the writer's actor: owner for an admin, the thread for a session). Its
// body carries the change and the whole map after it, so a read is the
// stream's last event and the stream is the history.
//
// Contract, version 1:
//
//	GET /api/v1/agentrt/brief/sizes  {sizes: {<page>: {<block>: S|M|L|XL}}, version}; version 0 and {} before the first change
//	PUT /api/v1/agentrt/brief/sizes  {page, block, size}: size S, M, L, XL, or default to take the choice back
//
// A page is the brief's preset id, or b:<block ids> for a page that names
// its blocks. Nothing acts on a size: it is the user's preference.
package briefsizes

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// EventType is the ledger's name for a change; StreamPrefix and the writer's
// actor name its stream.
const (
	EventType    = "brief_size_set"
	StreamPrefix = "brief:sizes:"
)

// Sizes are the bands a widget is drawn at (cardLayout's CELLS); Default
// takes a choice back to the registry's family.
var Sizes = []string{"S", "M", "L", "XL"}

const Default = "default"

// The limits of one user's map: pages and blocks it holds (LAW-12: it does
// not grow without bound).
const (
	MaxPages  = 200
	MaxBlocks = 200
)

var (
	pagePattern  = regexp.MustCompile(`^(?:[a-z0-9][a-z0-9-]{0,63}|b:[a-z0-9][a-z0-9,-]{0,255})$`)
	blockPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	// ErrNotMigrated: the database does not take the event type yet.
	ErrNotMigrated = errors.New("this database has not applied the brief size migration yet")
)

// Map is a user's choices: page, then block, then size.
type Map map[string]map[string]string

// Saved is a user's map as read; Version 0 means no change was made.
type Saved struct {
	Sizes   Map       `json:"sizes"`
	Version int       `json:"version"`
	SavedAt time.Time `json:"saved_at,omitzero"`
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{EventType},
		Bodies: map[string][]eventlog.Field{EventType: {
			{Name: "page", Kind: eventlog.Str}, {Name: "block", Kind: eventlog.Str},
			{Name: "size", Kind: eventlog.Str}, {Name: "sizes", Kind: eventlog.Any},
		}},
	})
}

// Check says what is wrong with a change, before anything is read or written.
func Check(page, block, size string) error {
	switch {
	case !pagePattern.MatchString(page):
		return errors.New("page is a preset id or b:<block ids>")
	case !blockPattern.MatchString(block):
		return errors.New("block is a block id")
	case size != Default && !isSize(size):
		return fmt.Errorf("size is one of S, M, L, XL or %s", Default)
	}
	return nil
}

func isSize(s string) bool {
	for _, x := range Sizes {
		if s == x {
			return true
		}
	}
	return false
}

// Stream is the stream of one actor's choices.
func Stream(actorID string) string { return StreamPrefix + actorID }

// mapOf reads the map an event body carries; anything not a size it drops.
func mapOf(body map[string]any) Map {
	out := Map{}
	pages, _ := body["sizes"].(map[string]any)
	for page, v := range pages {
		blocks, _ := v.(map[string]any)
		for block, s := range blocks {
			if size, ok := s.(string); ok && isSize(size) {
				if out[page] == nil {
					out[page] = map[string]string{}
				}
				out[page][block] = size
			}
		}
	}
	return out
}

// Apply is m with one change made, a new map; it does not change m.
func Apply(m Map, page, block, size string) (Map, error) {
	out := Map{}
	for p, blocks := range m {
		out[p] = map[string]string{}
		for b, s := range blocks {
			out[p][b] = s
		}
	}
	if size == Default {
		delete(out[page], block)
		if len(out[page]) == 0 {
			delete(out, page)
		}
		return out, nil
	}
	if out[page] == nil {
		if len(out) >= MaxPages {
			return nil, fmt.Errorf("a user keeps sizes for at most %d pages", MaxPages)
		}
		out[page] = map[string]string{}
	}
	if _, ok := out[page][block]; !ok && len(out[page]) >= MaxBlocks {
		return nil, fmt.Errorf("a page keeps sizes for at most %d blocks", MaxBlocks)
	}
	out[page][block] = size
	return out, nil
}

// Latest reads one actor's map.
func Latest(ctx context.Context, db eventlog.DB, actorID string) (Saved, error) {
	s := Saved{Sizes: Map{}}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		last, ok, err := eventlog.Last(ctx, tx, Stream(actorID))
		if err != nil || !ok {
			return err
		}
		s = Saved{Sizes: mapOf(last.Body), Version: int(last.Seq), SavedAt: last.At}
		return nil
	})
	return s, err
}

// Set records one change by w and answers the map after it.
func Set(ctx context.Context, db eventlog.DB, w actor.Writer, page, block, size string) (Saved, error) {
	if err := Check(page, block, size); err != nil {
		return Saved{}, err
	}
	var out Saved
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		stream := Stream(w.Actor)
		// Held to the commit: two changes at once each see the other's map.
		if err := eventlog.LockStream(ctx, tx, stream); err != nil {
			return err
		}
		last, ok, err := eventlog.Last(ctx, tx, stream)
		if err != nil {
			return err
		}
		before := Map{}
		if ok {
			before = mapOf(last.Body)
		}
		after, err := Apply(before, page, block, size)
		if err != nil {
			return err
		}
		raw, err := json.Marshal(after)
		if err != nil {
			return err
		}
		var sizes map[string]any
		if err := json.Unmarshal(raw, &sizes); err != nil {
			return err
		}
		ev, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: EventType, Actor: w.Actor,
			Body: map[string]any{"page": page, "block": block, "size": size, "sizes": sizes}})
		if err != nil {
			return err
		}
		out = Saved{Sizes: after, Version: int(ev.Seq), SavedAt: ev.At}
		return nil
	})
	return out, migrated(err)
}

// migrated turns the refusal of a database without the migration into ErrNotMigrated.
func migrated(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "23514" && pg.ConstraintName == "event_type_closed" {
		return ErrNotMigrated
	}
	return err
}
