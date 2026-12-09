// Package briefpages keeps each user's own summaries (BRIEF-SPEC 5f, Owner
// 2026-12-08): which widgets a summary page shows and in what order is the
// user's to set, not fixed in code. A user changes a built-in summary (a
// preset of the block registry: the registry's list is its default) or makes
// a new one from any registered widgets.
//
// A change is one brief_page_set event on the stream brief:pages:<actor> (the
// writer's actor: owner for an admin, the thread for a session). Its body
// carries the change and the whole map after it, so a read is the stream's
// last event and the stream is the history.
//
// Contract, version 1:
//
//	GET /api/v1/agentrt/brief/pages  {pages: {<page>: {title, blocks}}, version}; version 0 and {} before the first change
//	PUT /api/v1/agentrt/brief/pages  {page, title, blocks}: the page's whole list; reset true takes the page back
//	                                 (a preset to the registry's list, a user's own page away)
//
// A page is a preset id (the user's list for that summary) or my-<name> (a
// summary of the user's own). Nothing acts on a page: it is the user's
// preference; the widgets read what they always read.
package briefpages

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// EventType is the ledger's name for a change; StreamPrefix and the writer's
// actor name its stream.
const (
	EventType    = "brief_page_set"
	StreamPrefix = "brief:pages:"
	// OwnPrefix starts the key of a summary the user made.
	OwnPrefix = "my-"
)

// The limits of one user's map (LAW-12: it does not grow without bound).
const (
	MaxPages  = 100
	MaxBlocks = 60
	MaxTitle  = 60
)

var (
	pagePattern  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	blockPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	// ErrNotMigrated: the database does not take the event type yet.
	ErrNotMigrated = errors.New("this database has not applied the brief page migration yet")
)

// Page is one summary as the user set it: its title (a user's own page; a
// preset keeps the registry's) and its widgets in order.
type Page struct {
	Title  string   `json:"title,omitempty"`
	Blocks []string `json:"blocks"`
}

// Map is a user's pages by key.
type Map map[string]Page

// Saved is a user's map as read; Version 0 means no change was made.
type Saved struct {
	Pages   Map       `json:"pages"`
	Version int       `json:"version"`
	SavedAt time.Time `json:"saved_at,omitzero"`
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{EventType},
		Bodies: map[string][]eventlog.Field{EventType: {
			{Name: "page", Kind: eventlog.Str}, {Name: "reset", Kind: eventlog.Bool},
			{Name: "pages", Kind: eventlog.Any},
		}},
	})
}

// Own says whether a key is a summary the user made (not a preset's).
func Own(page string) bool { return strings.HasPrefix(page, OwnPrefix) }

// Check says what is wrong with a change, before anything is read or written.
func Check(page, title string, blocks []string, reset bool) error {
	if !pagePattern.MatchString(page) {
		return errors.New("page is a preset id or my-<name>")
	}
	if reset {
		return nil
	}
	if len([]rune(title)) > MaxTitle {
		return fmt.Errorf("a title is at most %d characters", MaxTitle)
	}
	if Own(page) && strings.TrimSpace(title) == "" {
		return errors.New("a summary of your own needs a title")
	}
	if len(blocks) > MaxBlocks {
		return fmt.Errorf("a summary holds at most %d widgets", MaxBlocks)
	}
	seen := map[string]bool{}
	for _, b := range blocks {
		if !blockPattern.MatchString(b) {
			return fmt.Errorf("%q is no block id", b)
		}
		if seen[b] {
			return fmt.Errorf("%s is listed twice", b)
		}
		seen[b] = true
	}
	return nil
}

// Stream is the stream of one actor's pages.
func Stream(actorID string) string { return StreamPrefix + actorID }

// mapOf reads the map an event body carries; anything malformed it drops.
func mapOf(body map[string]any) Map {
	out := Map{}
	pages, _ := body["pages"].(map[string]any)
	for key, v := range pages {
		p, _ := v.(map[string]any)
		if p == nil || !pagePattern.MatchString(key) {
			continue
		}
		page := Page{Blocks: []string{}}
		page.Title, _ = p["title"].(string)
		list, _ := p["blocks"].([]any)
		for _, b := range list {
			if s, ok := b.(string); ok && blockPattern.MatchString(s) {
				page.Blocks = append(page.Blocks, s)
			}
		}
		out[key] = page
	}
	return out
}

// Apply is m with one change made, a new map; it does not change m.
func Apply(m Map, page, title string, blocks []string, reset bool) (Map, error) {
	out := Map{}
	for k, p := range m {
		out[k] = Page{Title: p.Title, Blocks: append([]string{}, p.Blocks...)}
	}
	if reset {
		delete(out, page)
		return out, nil
	}
	if _, ok := out[page]; !ok && len(out) >= MaxPages {
		return nil, fmt.Errorf("a user keeps at most %d summaries", MaxPages)
	}
	t := strings.TrimSpace(title)
	if !Own(page) {
		t = "" // a preset keeps the registry's name
	}
	out[page] = Page{Title: t, Blocks: append([]string{}, blocks...)}
	return out, nil
}

// Latest reads one actor's map.
func Latest(ctx context.Context, db eventlog.DB, actorID string) (Saved, error) {
	s := Saved{Pages: Map{}}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		last, ok, err := eventlog.Last(ctx, tx, Stream(actorID))
		if err != nil || !ok {
			return err
		}
		s = Saved{Pages: mapOf(last.Body), Version: int(last.Seq), SavedAt: last.At}
		return nil
	})
	return s, err
}

// Set records one change by w and answers the map after it.
func Set(ctx context.Context, db eventlog.DB, w actor.Writer, page, title string, blocks []string, reset bool) (Saved, error) {
	if err := Check(page, title, blocks, reset); err != nil {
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
		after, err := Apply(before, page, title, blocks, reset)
		if err != nil {
			return err
		}
		raw, err := json.Marshal(after)
		if err != nil {
			return err
		}
		var pages map[string]any
		if err := json.Unmarshal(raw, &pages); err != nil {
			return err
		}
		ev, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: EventType, Actor: w.Actor,
			Body: map[string]any{"page": page, "reset": reset, "pages": pages}})
		if err != nil {
			return err
		}
		out = Saved{Pages: after, Version: int(ev.Seq), SavedAt: ev.At}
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
