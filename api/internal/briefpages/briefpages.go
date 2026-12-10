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
//	GET /api/v1/agentrt/brief/pages  {pages: {<page>: {title, blocks, groups}}, version}; version 0 and {} before the first change
//	PUT /api/v1/agentrt/brief/pages  {page, title, blocks, groups, off, sort}: the page's whole list; reset true takes the page back
//
// Groups (BRIEF-SPEC 5i, version 2 of the body; version 1 bodies have none):
// a group is one place in blocks, named group-<n>, drawn L or XL, holding
// widgets of its own in order. A widget is in one place only: the page's list
// or one group.
//
//	(a preset to the registry's list, a user's own page away)
//
// A page of one class over a scope (BRIEF-SPEC 5r, <class>-<domain> or
// <class>-all) fills itself with the registered widgets, so it also keeps what
// the user took off it, in off, and the order they chose in place of their
// own, in sort; a widget in neither list is new and comes last.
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
	// MaxGroups: groups on one page.
	MaxGroups = 20
)

var (
	pagePattern  = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	blockPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)
	groupPattern = regexp.MustCompile(`^group-[0-9]{1,3}$`)
	// ErrNotMigrated: the database does not take the event type yet.
	ErrNotMigrated = errors.New("this database has not applied the brief page migration yet")
)

// Page is one summary as the user set it: its title (a user's own page; a
// preset keeps the registry's) and its widgets in order. Off and Sort are for
// a page that fills itself: what was taken off it, and a sort in place of the
// user's own order ("" keeps theirs).
type Page struct {
	Title  string           `json:"title,omitempty"`
	Blocks []string         `json:"blocks"`
	Groups map[string]Group `json:"groups,omitempty"`
	Off    []string         `json:"off,omitempty"`
	Sort   string           `json:"sort,omitempty"`
}

// sorts are the orders a page may be kept in.
var sorts = map[string]bool{"": true, "domain": true, "urgent": true, "goal": true}

// Group is a place on a page that holds widgets of its own: its title, the
// size it is drawn (L or XL) and its widgets in order.
type Group struct {
	Title  string   `json:"title,omitempty"`
	Size   string   `json:"size"`
	Blocks []string `json:"blocks"`
}

// clone is a deep copy of p.
func (p Page) clone() Page {
	out := Page{Title: p.Title, Blocks: append([]string{}, p.Blocks...), Off: append([]string(nil), p.Off...), Sort: p.Sort}
	if len(p.Groups) > 0 {
		out.Groups = map[string]Group{}
		for k, g := range p.Groups {
			out.Groups[k] = Group{Title: g.Title, Size: g.Size, Blocks: append([]string{}, g.Blocks...)}
		}
	}
	return out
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
func Check(page string, p Page, reset bool) error {
	if !pagePattern.MatchString(page) {
		return errors.New("page is a preset id or my-<name>")
	}
	if reset {
		return nil
	}
	if len([]rune(p.Title)) > MaxTitle {
		return fmt.Errorf("a title is at most %d characters", MaxTitle)
	}
	if Own(page) && strings.TrimSpace(p.Title) == "" {
		return errors.New("a summary of your own needs a title")
	}
	if len(p.Groups) > MaxGroups {
		return fmt.Errorf("a summary holds at most %d groups", MaxGroups)
	}
	seen := map[string]bool{}
	widgets := 0
	see := func(b string) error {
		if !blockPattern.MatchString(b) {
			return fmt.Errorf("%q is no block id", b)
		}
		if seen[b] {
			return fmt.Errorf("%s is listed twice", b)
		}
		seen[b] = true
		return nil
	}
	for _, b := range p.Blocks {
		if err := see(b); err != nil {
			return err
		}
		if groupPattern.MatchString(b) {
			if _, ok := p.Groups[b]; !ok {
				return fmt.Errorf("%s is placed but not defined", b)
			}
			continue
		}
		widgets++
	}
	for k, g := range p.Groups {
		if !groupPattern.MatchString(k) {
			return fmt.Errorf("%q is no group id (group-<n>)", k)
		}
		if !seen[k] {
			return fmt.Errorf("%s is defined but not placed", k)
		}
		if g.Size != "L" && g.Size != "XL" {
			return fmt.Errorf("%s is drawn L or XL", k)
		}
		if len([]rune(g.Title)) > MaxTitle {
			return fmt.Errorf("a title is at most %d characters", MaxTitle)
		}
		for _, b := range g.Blocks {
			if groupPattern.MatchString(b) {
				return fmt.Errorf("%s holds a group; groups do not nest", k)
			}
			if err := see(b); err != nil {
				return err
			}
			widgets++
		}
	}
	for _, b := range p.Off {
		if err := see(b); err != nil {
			return err
		}
		widgets++
	}
	if !sorts[p.Sort] {
		return fmt.Errorf("a page is sorted by domain, urgent or goal, not %q", p.Sort)
	}
	if widgets > MaxBlocks {
		return fmt.Errorf("a summary holds at most %d widgets", MaxBlocks)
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
		off, _ := p["off"].([]any)
		for _, b := range off {
			if s, ok := b.(string); ok && blockPattern.MatchString(s) {
				page.Off = append(page.Off, s)
			}
		}
		if s, _ := p["sort"].(string); sorts[s] {
			page.Sort = s
		}
		if gs, ok := p["groups"].(map[string]any); ok {
			for gk, gv := range gs {
				g, _ := gv.(map[string]any)
				if g == nil || !groupPattern.MatchString(gk) {
					continue
				}
				grp := Group{Blocks: []string{}}
				grp.Title, _ = g["title"].(string)
				grp.Size, _ = g["size"].(string)
				gl, _ := g["blocks"].([]any)
				for _, b := range gl {
					if s, ok := b.(string); ok && blockPattern.MatchString(s) {
						grp.Blocks = append(grp.Blocks, s)
					}
				}
				if page.Groups == nil {
					page.Groups = map[string]Group{}
				}
				page.Groups[gk] = grp
			}
		}
		out[key] = page
	}
	return out
}

// Apply is m with one change made, a new map; it does not change m.
func Apply(m Map, page string, p Page, reset bool) (Map, error) {
	out := Map{}
	for k, v := range m {
		out[k] = v.clone()
	}
	if reset {
		delete(out, page)
		return out, nil
	}
	if _, ok := out[page]; !ok && len(out) >= MaxPages {
		return nil, fmt.Errorf("a user keeps at most %d summaries", MaxPages)
	}
	next := p.clone()
	next.Title = strings.TrimSpace(next.Title)
	if !Own(page) {
		next.Title = "" // a preset keeps the registry's name
	}
	for k, g := range next.Groups {
		g.Title = strings.TrimSpace(g.Title)
		next.Groups[k] = g
	}
	out[page] = next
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
func Set(ctx context.Context, db eventlog.DB, w actor.Writer, page string, p Page, reset bool) (Saved, error) {
	if err := Check(page, p, reset); err != nil {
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
		after, err := Apply(before, page, p, reset)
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
