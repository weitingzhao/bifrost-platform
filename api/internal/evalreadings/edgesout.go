package evalreadings

import (
	"context"
	"encoding/json"
	"errors"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// errNoEventLog: the platform lends no event log to read the letters from.
var errNoEventLog = errors.New("the event log is not readable on this platform")

// EdgeDays is the window of the edges lent to the workforce read: the last 7
// whole Chicago days that have ended.
const EdgeDays = 7

// edgesKept is the last edges answer: a closed window does not change, so it
// is computed once per window.
var edgesKept struct {
	sync.Mutex
	to  time.Time
	raw json.RawMessage
	at  time.Time
}

// WorkforceEdges answers the domain_edge_* readings of the last EdgeDays
// ended days as {"window": ..., "readings": [...]}, with the time they were
// computed: catalog.WorkforceInputs.Edges takes it as it comes. db nil or a
// failed read is an error; the readout's other readings are not computed.
func WorkforceEdges(db func() eventlog.DB, lk Lookups) func(ctx context.Context) (json.RawMessage, time.Time, error) {
	return func(ctx context.Context) (json.RawMessage, time.Time, error) {
		w := ClosedWindow(time.Now(), EdgeDays)
		edgesKept.Lock()
		defer edgesKept.Unlock()
		if edgesKept.raw != nil && edgesKept.to.Equal(w.To) {
			return edgesKept.raw, edgesKept.at, nil
		}
		var d eventlog.DB
		if db != nil {
			d = db()
		}
		if d == nil {
			return nil, time.Time{}, errNoEventLog
		}
		rs, err := edgeOnly(ctx, d, lk, w)
		if err != nil {
			return nil, time.Time{}, err
		}
		raw, err := json.Marshal(struct {
			Window   Window    `json:"window"`
			Readings []Reading `json:"readings"`
		}{w, rs})
		if err != nil {
			return nil, time.Time{}, err
		}
		edgesKept.to, edgesKept.raw, edgesKept.at = w.To, raw, time.Now().UTC()
		return raw, edgesKept.at, nil
	}
}

// edgeOnly is edgeReadings over the event log in its own read-only snapshot.
func edgeOnly(ctx context.Context, db eventlog.DB, lk Lookups, w Window) ([]Reading, error) {
	tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead})
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	src := ledgerSource{
		ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
			return eventlog.OfType(ctx, tx, typ, from, to)
		},
		letters:  func(from, to time.Time) ([]letterRow, error) { return readLetters(ctx, tx, from, to) },
		ctx:      ctx,
		domainOf: memoDomains(lk.DomainOf),
	}
	return src.edgeReadings(w)
}
