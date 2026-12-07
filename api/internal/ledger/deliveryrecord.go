package ledger

import (
	"context"
	"encoding/json"
	"log/slog"
	"reflect"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// An item's delivery is kept in agentrt.ledger_delivery (migration 0064;
// 5-approvals/I34, the Owner's direction of 2026-12-06): every page computed
// with the commit lineage read whole writes the items whose delivery
// changed, and a page that cannot read the lineage (a fresh process takes a
// minute and more; PROD 2026-12-06 19:34 CT, 10-cockpit read 25, 31, 33 of
// 44 with items unread) reads an item's row instead, while the item's
// newest version is the one the row was computed under. A newer version
// makes the row stale: the item reads as before until a page computes it.
// A database without the table reads every page as before.

// recordedRow is a row of agentrt.ledger_delivery.
type recordedRow struct {
	Delivery  Delivery
	VersionAt time.Time
}

// recordedKey is the page memo's key for the rows.
const recordedKey = "ledger:recorded"

// recordedDeliveries is every row, read once a page; nil when the table is
// not read (no page memo, no database, or no table yet).
func (rt Routes) recordedDeliveries(ctx context.Context) map[string]recordedRow {
	if rt.recorded != nil {
		return rt.recorded
	}
	if rt.Host == nil {
		return nil
	}
	v, ok, err := PageMemo(ctx, recordedKey, func() (any, error) {
		return readRecorded(ctx, rt.Host.DB())
	})
	if !ok || err != nil {
		return nil
	}
	rows, _ := v.(map[string]recordedRow)
	return rows
}

func readRecorded(ctx context.Context, db eventlog.DB) (map[string]recordedRow, error) {
	out := map[string]recordedRow{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rs, err := tx.Query(ctx, `SELECT item_id, delivered, delivered_at, why, stages, in_flight, version_at FROM agentrt.ledger_delivery`)
		if err != nil {
			return err
		}
		defer rs.Close()
		for rs.Next() {
			var id string
			var r recordedRow
			var at *time.Time
			var stages []byte
			if err := rs.Scan(&id, &r.Delivery.Delivered, &at, &r.Delivery.Why, &stages, &r.Delivery.InFlight, &r.VersionAt); err != nil {
				return err
			}
			if at != nil {
				t := at.UTC()
				r.Delivery.DeliveredAt = &t
			}
			if len(stages) > 0 {
				var s Stages
				if json.Unmarshal(stages, &s) == nil {
					r.Delivery.Stages = &s
				}
			}
			out[id] = r
		}
		return rs.Err()
	})
	if err != nil {
		slog.Warn("ledger: recorded deliveries not read", "error", err)
		return nil, err
	}
	return out, nil
}

// newestAt is when an item's newest version was written, as its page read
// the versions; zero outside a page.
func newestAt(ctx context.Context, id string) time.Time {
	vs := versionsOf(ctx, id)
	if len(vs) == 0 {
		return time.Time{}
	}
	return vs[len(vs)-1].At
}

// recordedFor is an item's row when it was computed under the item's newest
// version.
func (rt Routes) recordedFor(ctx context.Context, id string) (*Delivery, bool) {
	at := newestAt(ctx, id)
	if at.IsZero() {
		return nil, false
	}
	r, ok := rt.recordedDeliveries(ctx)[id]
	if !ok || !r.VersionAt.Equal(at) {
		return nil, false
	}
	d := r.Delivery
	return &d, true
}

// record writes an item's delivery computed with every commit read, when it
// differs from its row. A failed write is logged: the page stands without it.
func (rt Routes) record(ctx context.Context, e Entry, d *Delivery) {
	rows := rt.recordedDeliveries(ctx)
	at := newestAt(ctx, e.ID)
	// A replay (rt.rows set: ledgerdiff, -serve included) never writes:
	// its host has no database.
	if rows == nil || d == nil || at.IsZero() || rt.Host == nil || rt.rows != nil {
		return
	}
	r, had := rows[e.ID]
	if had && r.VersionAt.Equal(at) && sameDelivery(r.Delivery, *d) {
		return
	}
	// A delivered row is taken back only by a newer version of the item,
	// never by a later page under the same version; and "no commit names
	// it in the window" says the lineage was read short, not that the item
	// is undelivered. PROD 2026-12-06 21:00 CT: 18 rows read not delivered
	// for items every warm page served delivered (13 of them "no commit
	// names"), so a fresh process read them undelivered.
	if !d.Delivered && (had && r.Delivery.Delivered && r.VersionAt.Equal(at) || len(e.Work)+len(e.Commits) > 0 && d.Stages == nil && strings.HasPrefix(d.Why, "no commit names ")) {
		return
	}
	var stages []byte
	if d.Stages != nil {
		stages, _ = json.Marshal(d.Stages)
	}
	why := d.Why
	if len(why) > 2000 {
		why = why[:2000]
	}
	err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO agentrt.ledger_delivery (item_id, line, delivered, delivered_at, why, stages, in_flight, version_at, computed_at)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())
ON CONFLICT (item_id) DO UPDATE SET line = EXCLUDED.line, delivered = EXCLUDED.delivered, delivered_at = EXCLUDED.delivered_at,
  why = EXCLUDED.why, stages = EXCLUDED.stages, in_flight = EXCLUDED.in_flight, version_at = EXCLUDED.version_at, computed_at = now()`,
			e.ID, e.Line, d.Delivered, d.DeliveredAt, why, stages, d.InFlight, at)
		return err
	})
	if err != nil {
		slog.Warn("ledger: delivery not recorded", "item", e.ID, "error", err)
	}
}

// sameDelivery compares two deliveries by value (times by instant).
func sameDelivery(a, b Delivery) bool {
	if (a.DeliveredAt == nil) != (b.DeliveredAt == nil) || a.DeliveredAt != nil && !a.DeliveredAt.Equal(*b.DeliveredAt) {
		return false
	}
	a.DeliveredAt, b.DeliveredAt = nil, nil
	return reflect.DeepEqual(a, b)
}

// commitsRead says whether this page read the commit lineage (no reason
// left in its commitsUnreadKey).
func commitsRead(ctx context.Context) bool {
	why, ok := ctx.Value(commitsUnreadKey{}).(*string)
	return !ok || *why == ""
}
