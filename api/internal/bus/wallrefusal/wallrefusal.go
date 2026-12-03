// Package wallrefusal records the requests the platform's gates turn away
// (401, 403, 413, 429, and a 409 its gate marked) on the bus as wall.request.refused, one event per wall,
// caller, status and route per minute with a count. The wall_blocks reading
// counts them per gate and, through the map's wall rows, per law (TD-603 is
// not this; this is LAW-17 四's ninety-day record of each gate).
//
// A refusing function names its gate with Mark before it writes the status;
// a refusal nobody marked is recorded under route:<METHOD pattern>.
package wallrefusal

import (
	"context"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"sort"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Type is the event.
const Type = "wall.request.refused"

// Ref is the reading the events feed.
const Ref = "/api/v1/readings/wall-blocks"

const busActor = "controller"

// maxKeys bounds one minute's distinct (wall, actor, status, route): routes
// and tokens are finite, so only a fault reaches it; past it a minute's
// further refusals are counted under Overflow.
const maxKeys = 1000

// Overflow is the wall a minute's refusals past maxKeys are counted under.
const Overflow = "overflow"

var (
	declaredRE = regexp.MustCompile(`^[a-z0-9][a-z0-9._-]{0,119}$`)
	routeRE    = regexp.MustCompile(`^route:[A-Z]{3,7} /[!-~]{0,250}$`)
	actorRE    = regexp.MustCompile(`^[!-~]{1,120}$`)
	threadRE   = regexp.MustCompile(`^thread:[A-Za-z0-9._:-]{1,128}$`)
)

// Refused says which statuses are a gate turning a request away.
// not-a-wall: classifies refusal records; the gates that refuse declare themselves
func Refused(status int) bool {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden, http.StatusRequestEntityTooLarge, http.StatusTooManyRequests:
		return true
	}
	return false
}

// RefusedBy says whether status, answered with wall marked (or ""), is a gate
// turning the request away: the statuses of Refused, or a 409 its gate
// marked (a gate that refuses because of the state it guards answers 409).
func RefusedBy(status int, wall string) bool {
	return Refused(status) || status == http.StatusConflict && declaredRE.MatchString(wall)
}

// Route is a request's route as events name it: "<METHOD> <pattern>".
func Route(method, pattern string) string { return method + " " + pattern }

// RouteWall is the wall of an unmarked refusal.
func RouteWall(route string) string { return "route:" + route }

func validWall(w string) bool { return declaredRE.MatchString(w) || routeRE.MatchString(w) }

type slotKey struct{}

type slot struct {
	mu   sync.Mutex
	wall string
}

// With gives a request's context the slot Mark writes; the middleware calls it.
func With(ctx context.Context) context.Context {
	return context.WithValue(ctx, slotKey{}, &slot{})
}

// Mark names the gate refusing this request (its wall: declaration id). Outside
// a request carrying the slot, or with an id that is not a wall id, it does
// nothing.
func Mark(ctx context.Context, wall string) {
	s, _ := ctx.Value(slotKey{}).(*slot)
	if s == nil || !declaredRE.MatchString(wall) {
		return
	}
	s.mu.Lock()
	s.wall = wall
	s.mu.Unlock()
}

// Marked is the wall Mark named on ctx, or "".
func Marked(ctx context.Context) string {
	s, _ := ctx.Value(slotKey{}).(*slot)
	if s == nil {
		return ""
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.wall
}

// Key is what one event counts.
type Key struct {
	Wall, Actor, Route string
	Status             int
	// Thread is the thread the request said it came from (its
	// X-Bifrost-Session header): what it said, not bound to its token; ""
	// when it said none or nothing that names a thread.
	Thread string
}

// Row is one key's minute.
type Row struct {
	Key
	Count       int
	First, Last time.Time
}

// Counter gathers refusals between flushes.
type Counter struct {
	mu   sync.Mutex
	rows map[Key]*Row
}

// NewCounter is an empty counter.
func NewCounter() *Counter { return &Counter{rows: map[Key]*Row{}} }

// Observe counts one refusal at t.
func (c *Counter) Observe(k Key, t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	r := c.rows[k]
	if r == nil {
		if len(c.rows) >= maxKeys {
			k = Key{Wall: Overflow, Actor: "anonymous", Route: "*", Status: k.Status}
			r = c.rows[k]
		}
		if r == nil {
			r = &Row{Key: k, First: t}
			c.rows[k] = r
		}
	}
	r.Count++
	r.Last = t
}

// Drain takes what was gathered, in a stable order.
func (c *Counter) Drain() []Row {
	c.mu.Lock()
	rows := c.rows
	c.rows = map[Key]*Row{}
	c.mu.Unlock()
	out := make([]Row, 0, len(rows))
	for _, r := range rows {
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool {
		a, b := out[i].Key, out[j].Key
		if a.Wall != b.Wall {
			return a.Wall < b.Wall
		}
		if a.Route != b.Route {
			return a.Route < b.Route
		}
		if a.Actor != b.Actor {
			return a.Actor < b.Actor
		}
		if a.Thread != b.Thread {
			return a.Thread < b.Thread
		}
		return a.Status < b.Status
	})
	return out
}

// valid says the bus can name r.
func valid(r Row) bool {
	return (validWall(r.Wall) || r.Wall == Overflow) && RefusedBy(r.Status, r.Wall) && actorRE.MatchString(r.Actor) &&
		(r.Thread == "" || threadRE.MatchString(r.Thread)) &&
		(r.Route == "*" || routeRE.MatchString("route:"+r.Route)) && r.Count > 0 && !r.First.IsZero() && !r.Last.Before(r.First)
}

const stamp = "2006-01-02T15:04:05Z"

// Body is r's event body. thread_said is the thread the request said it came
// from, unchecked against its token; it is left out when it said none.
func Body(r Row) map[string]any {
	b := map[string]any{
		"subject": r.Wall, "ref": Ref, "wall": r.Wall, "status": r.Status, "route": r.Route, "actor": r.Actor,
		"count": r.Count, "first_at": r.First.UTC().Format(stamp), "last_at": r.Last.UTC().Format(stamp),
	}
	if r.Thread != "" {
		b["thread_said"] = r.Thread
	}
	return b
}

// sessionHeader is where a thread names itself (actor.ThreadActor).
const sessionHeader = "X-Bifrost-Session"

// saidThread is the thread r's session header names, or "".
func saidThread(r *http.Request) string {
	s := r.Header.Get(sessionHeader)
	if s == "" {
		return ""
	}
	t, err := actor.ThreadActor(s)
	if err != nil {
		return ""
	}
	return t
}

// Write records rows in one transaction. Before the bus's actor exists it
// writes nothing.
func Write(ctx context.Context, db eventlog.DB, rows []Row) error {
	for _, r := range rows {
		if !valid(r) {
			return fmt.Errorf("wallrefusal: %q %s %d cannot be named on the bus", r.Wall, r.Route, r.Status)
		}
	}
	if len(rows) == 0 {
		return nil
	}
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if ok, err := actor.Exists(ctx, tx, busActor); err != nil || !ok {
			return err
		}
		for _, r := range rows {
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "wall:" + r.Wall, Type: Type, Actor: busActor, Body: Body(r)}); err != nil {
				return err
			}
		}
		return nil
	})
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Bodies: map[string][]eventlog.Field{Type: {
			{Name: "subject", Kind: eventlog.Str}, {Name: "ref", Kind: eventlog.Str},
			{Name: "wall", Kind: eventlog.Str}, {Name: "status", Kind: eventlog.Int},
			{Name: "route", Kind: eventlog.Str}, {Name: "actor", Kind: eventlog.Str},
			{Name: "count", Kind: eventlog.Int}, {Name: "thread_said", Kind: eventlog.Str, Optional: true},
			{Name: "first_at", Kind: eventlog.Str}, {Name: "last_at", Kind: eventlog.Str},
		}},
		After: map[string]func(map[string]any) error{Type: func(b map[string]any) error {
			wall, _ := b["wall"].(string)
			if b["subject"] != wall || b["ref"] != Ref || !(validWall(wall) || wall == Overflow) {
				return eventlog.Invalid("%s: subject is the wall, ref is %s", Type, Ref)
			}
			return nil
		}},
	})
}

// Middleware counts every request a gate turns away into c. who names the
// caller; it is asked only when a request is refused.
func Middleware(c *Counter, who func(*http.Request) string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)
			r = r.WithContext(With(r.Context()))
			next.ServeHTTP(ww, r)
			wall := Marked(r.Context())
			if !RefusedBy(ww.Status(), wall) {
				return
			}
			rctx := chi.RouteContext(r.Context())
			if rctx == nil || rctx.RoutePattern() == "" {
				return
			}
			route := Route(r.Method, rctx.RoutePattern())
			if wall == "" {
				wall = RouteWall(route)
			}
			name := who(r)
			if !actorRE.MatchString(name) {
				name = "anonymous"
			}
			c.Observe(Key{Wall: wall, Actor: name, Route: route, Status: ww.Status(), Thread: saidThread(r)}, time.Now())
		})
	}
}

// FlushEvery is how often StartFlush writes what was gathered.
const FlushEvery = time.Minute

// StartFlush writes c's refusals every minute. A failed write is logged and its
// minute dropped: recording never holds up a request. Before db connects
// (nil) a minute is dropped too.
func StartFlush(c *Counter, db func() eventlog.DB) {
	safego.Go("wall-refusal-flush", func() {
		t := time.NewTicker(FlushEvery)
		defer t.Stop()
		for range t.C {
			flush(c, db())
		}
	})
}

func flush(c *Counter, db eventlog.DB) {
	rows := c.Drain()
	if len(rows) == 0 || db == nil {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := Write(ctx, db, rows); err != nil {
		slog.Warn("wall refusals not recorded", "rows", len(rows), "err", err)
	}
}
