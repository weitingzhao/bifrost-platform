package ledger

import (
	"context"
	"encoding/json"
	"log/slog"
	"reflect"
	"slices"
	"sort"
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
// delivery inputs are the ones the row was computed under (deliveryAt). A
// version that changes them makes the row stale: the item reads as before
// until a page computes it; one that changes only the title, text or round
// does not.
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

// deliveredRow is one item's recorded delivery, read for a write; nil when
// there is none or it is not read (a write is not held back by the read).
func (rt Routes) deliveredRow(ctx context.Context, id string) *Delivery {
	if rt.recorded != nil {
		if r, ok := rt.recorded[id]; ok {
			d := r.Delivery
			return &d
		}
		return nil
	}
	if rt.Host == nil {
		return nil
	}
	var d Delivery
	var at *time.Time
	err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT delivered, delivered_at FROM agentrt.ledger_delivery WHERE item_id = $1`, id).Scan(&d.Delivered, &at)
	})
	if err != nil {
		return nil
	}
	if at != nil {
		t := at.UTC()
		d.DeliveredAt = &t
	}
	return &d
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

// deliveryAt is when the item's newest version that changed what its
// delivery is computed from (kind, work, commits, delivered_by, more,
// dropped, handed_to, superseded) was written; zero outside a page. A
// version that changes only the title, text or round leaves it: PROD
// 2026-12-06 21:30 CT, 10-cockpit/I44 rewritten with only its text changed
// read not delivered while its commit's release step was not read.
func deliveryAt(ctx context.Context, id string) time.Time {
	vs := versionsOf(ctx, id)
	for i := len(vs) - 1; i > 0; i-- {
		if !sameDeliveryInputs(vs[i].Entry, vs[i-1].Entry) {
			return vs[i].At
		}
	}
	if len(vs) == 0 {
		return time.Time{}
	}
	return vs[0].At
}

func sameDeliveryInputs(a, b Entry) bool {
	return a.Kind == b.Kind && a.More == b.More && a.Dropped == b.Dropped &&
		slices.Equal(a.Work, b.Work) && slices.Equal(a.Commits, b.Commits) && slices.Equal(a.DeliveredBy, b.DeliveredBy) &&
		reflect.DeepEqual(a.HandedTo, b.HandedTo) && slices.Equal(a.Superseded, b.Superseded) && a.MovedTo == b.MovedTo
}

// sameMovedInputs compares what two items' deliveries are computed from,
// apart from where each sits (handed_to, moved_to): an item moved to another
// line and the copy it moved to (5-approvals/I43).
func sameMovedInputs(a, b Entry) bool {
	a.HandedTo, a.MovedTo, b.HandedTo, b.MovedTo = nil, "", nil, ""
	return sameDeliveryInputs(a, b)
}

// movedFromKey is the page memo's key for the items moved to each id.
const movedFromKey = "ledger:moved-from"

// movedFrom are the newest versions of the items whose moved_to names id,
// in id order, as the page read them; nil outside a page.
func movedFrom(ctx context.Context, id string) []Version {
	v, ok, _ := PageMemo(ctx, movedFromKey, func() (any, error) {
		all, _, _ := PageMemo(ctx, versionsKey, func() (any, error) { return map[string][]Version(nil), nil })
		vs, _ := all.(map[string][]Version)
		out := map[string][]Version{}
		for _, h := range vs {
			if len(h) > 0 && h[len(h)-1].MovedTo != "" {
				last := h[len(h)-1]
				out[last.MovedTo] = append(out[last.MovedTo], last)
			}
		}
		for _, l := range out {
			sort.Slice(l, func(i, j int) bool { return lineIDLess(l[i].ID, l[j].ID) })
		}
		return out, nil
	})
	if !ok {
		return nil
	}
	m, _ := v.(map[string][]Version)
	return m[id]
}

// carriedRow is the row of an item moved to e (moved_to names e.ID) whose
// delivery inputs are e's: the item and its copy deliver the same commits,
// so the copy reads the delivery recorded before the move (5-approvals/I43).
func (rt Routes) carriedRow(ctx context.Context, e Entry) (recordedRow, bool) {
	rows := rt.recordedDeliveries(ctx)
	if rows == nil {
		return recordedRow{}, false
	}
	for _, x := range movedFrom(ctx, e.ID) {
		if r, ok := rows[x.ID]; ok && sameMovedInputs(x.Entry, e) {
			return r, true
		}
	}
	return recordedRow{}, false
}

// carry keeps the delivered_at an item had before it moved: a copy's first
// version is written at the move, so its own versions read it delivered from
// then. A delivered d takes the carried row's earlier delivered_at; any
// other d is answered as it is.
func (rt Routes) carry(ctx context.Context, e Entry, d *Delivery) *Delivery {
	if d == nil || !d.Delivered || e.Kind != KindItem {
		return d
	}
	r, ok := rt.carriedRow(ctx, e)
	if !ok || !r.Delivery.Delivered || r.Delivery.DeliveredAt == nil || d.DeliveredAt != nil && !r.Delivery.DeliveredAt.Before(*d.DeliveredAt) {
		return d
	}
	out := *d
	at := *r.Delivery.DeliveredAt
	out.DeliveredAt = &at
	return &out
}

// current says whether a row was computed under the item's delivery as its
// versions now stand: at or after deliveryAt.
func (r recordedRow) current(ctx context.Context, id string) bool {
	at := deliveryAt(ctx, id)
	return !at.IsZero() && !r.VersionAt.Before(at)
}

// recordedFor is an item's row when it was computed under the item's
// delivery inputs as they now stand (deliveryAt).
func (rt Routes) recordedFor(ctx context.Context, id string) (*Delivery, bool) {
	r, ok := rt.recordedDeliveries(ctx)[id]
	if !ok || !r.current(ctx, id) {
		// A copy with no row of its own reads the row of the item that
		// moved to it, while their delivery inputs are the same (5-approvals/I43).
		vs := versionsOf(ctx, id)
		if ok || len(vs) == 0 {
			return nil, false
		}
		if r, ok = rt.carriedRow(ctx, vs[len(vs)-1].Entry); !ok {
			return nil, false
		}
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
	// A copy keeps the delivered_at recorded for the item that moved to it.
	d = rt.carry(ctx, e, d)
	r, had := rows[e.ID]
	had = had && r.current(ctx, e.ID)
	if had && sameDelivery(r.Delivery, *d) {
		return
	}
	// A delivered row is taken back only by a newer version of the item,
	// never by a later page under the same version; and "no commit names
	// it in the window" says the lineage was read short, not that the item
	// is undelivered. PROD 2026-12-06 21:00 CT: 18 rows read not delivered
	// for items every warm page served delivered (13 of them "no commit
	// names"), so a fresh process read them undelivered.
	if !d.Delivered && (had && r.Delivery.Delivered || len(e.Work)+len(e.Commits) > 0 && d.Stages == nil && strings.HasPrefix(d.Why, "no commit names ")) {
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
