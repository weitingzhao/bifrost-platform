// Package cataloglanding writes catalog.landing.changed to the ledger: after
// each scan round the map compares every clause's landing with the last
// event of the clause's stream and writes one event where it changed. The
// event carries the clause's state (landed, unlanded, exempt), how many
// places it lands at by kind, the landing rule it was measured by, and a
// digest; the places themselves are served by ref (GET /api/v1/catalog/status,
// laws_landing). The body's shape is declared in the register (rocket.yaml).
//
// lands: LAW-1.9 kind: measure
package cataloglanding

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"log/slog"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
)

// Type is the registered event type; Actor who writes it; Ref the register's
// ref, compared word for word with the body's.
const (
	Type  = "catalog.landing.changed"
	Actor = "service:catalog"
	Ref   = "/api/v1/catalog/status"
)

// Stream is one clause's stream: its events are its landing over time.
func Stream(clause string) string { return "catalog-landing:" + clause }

// States of a clause.
const (
	StateLanded   = "landed"
	StateUnlanded = "unlanded"
	StateExempt   = "exempt"
)

// Body is the event body of a clause's landing under rule.
func Body(rule int, c catalog.ClauseLanding) map[string]any {
	kinds := map[string]any{}
	places := 0
	for k, n := range c.Kinds {
		kinds[k] = n
		places += n
	}
	state := StateUnlanded
	switch {
	case c.Exempt:
		state = StateExempt
	case places > 0:
		state = StateLanded
	}
	return map[string]any{"subject": c.ID, "clause": c.ID, "state": state, "places": places, "kinds": kinds,
		"rule": rule, "digest": Digest(rule, state, c), "ref": Ref, "change": "changed"}
}

// Digest tells two landings apart without carrying the places: the first 16
// hex of the SHA-256 of the rule, the state, the counts by kind and the
// places the reading names.
func Digest(rule int, state string, c catalog.ClauseLanding) string {
	kinds := make([]string, 0, len(c.Kinds))
	for k := range c.Kinds {
		kinds = append(kinds, k)
	}
	sort.Strings(kinds)
	counts := make([]any, 0, 2*len(kinds))
	for _, k := range kinds {
		counts = append(counts, k, c.Kinds[k])
	}
	where := append([]string(nil), c.Where...)
	sort.Strings(where)
	raw, _ := json.Marshal([]any{rule, state, counts, where})
	sum := sha256.Sum256(raw)
	return hex.EncodeToString(sum[:])[:16]
}

// Same is whether a kept body says what body says (the digest decides).
func Same(kept, body map[string]any) bool {
	d, _ := kept["digest"].(string)
	return kept != nil && strings.TrimSpace(d) == body["digest"]
}

// Writer appends to the ledger; DB is nil while it is not connected.
type Writer struct {
	DB func() eventlog.DB
}

var errNoLedger = errors.New("bus cataloglanding: the ledger is not connected")

// Write appends an event for each clause whose landing differs from its
// stream's last event (or whose stream is empty), one transaction per clause
// under the stream's lock; it returns how many it wrote.
func (w Writer) Write(ctx context.Context, r catalog.LandingReading) (int, error) {
	var db eventlog.DB
	if w.DB != nil {
		db = w.DB()
	}
	if db == nil {
		return 0, errNoLedger
	}
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		return actor.RegisterController(ctx, tx, Actor, "Map scan", "the map's scan, registered at its first write")
	}); err != nil {
		return 0, err
	}
	n := 0
	for _, c := range r.List {
		if err := ctx.Err(); err != nil {
			return n, err
		}
		body := Body(r.Rule, c)
		stream := Stream(c.ID)
		wrote := false
		err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			wrote = false
			if err := eventlog.LockStream(ctx, tx, stream); err != nil {
				return err
			}
			last, ok, err := eventlog.Last(ctx, tx, stream)
			if err != nil {
				return err
			}
			if ok && last.Type == Type && Same(last.Body, body) {
				return nil
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: Type, Actor: Actor, Body: body}); err != nil {
				return err
			}
			wrote = true
			return nil
		})
		if err != nil {
			return n, err
		}
		if wrote {
			n++
		}
	}
	return n, nil
}

// Kept writes the changes of one round's reading (catalog.Scanner's
// LandingChanged): the scan does not wait on a ledger that is not connected.
func (w Writer) Kept(ctx context.Context, r catalog.LandingReading) {
	if n, err := w.Write(ctx, r); err != nil {
		slog.Warn("cataloglanding: clause landing to the ledger", "written", n, "err", err)
	}
}
