package auditstore

import (
	"context"
	"errors"
	"log/slog"
	"strconv"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// errNotConnected answers a table read before the database is connected.
var errNotConnected = errors.New("the agent runtime database is not connected yet")

// Bind writes every record of log as a row, and lets GET /audit read the
// rows; once the database is connected the document is no longer rewritten
// (TD-602). process names the writer (api,
// workers); db is nil until the database connects. A failed row is logged;
// the record and its action stand.
func Bind(log *actuation.AuditLog, process string, db func() eventlog.DB) {
	log.OnRecord(func(r actuation.AuditRecord) {
		safego.Go("audit-row", func() {
			d := db()
			if d == nil {
				return
			}
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			row := Row{RecordedAt: r.At, Process: process, Actor: r.Actor, Role: string(r.Role), Origin: r.Origin,
				Action: r.Action, Target: r.Target, Status: r.Status, Detail: r.Detail}
			if err := Insert(ctx, d, row); err != nil {
				slog.Warn("audit row not written", "action", r.Action, "error", err)
			}
		})
	})
	log.StoreInTable(func() bool { return db() != nil })
	log.UseTable(func(ctx context.Context, before int64, limit int) ([]actuation.AuditRecord, bool, error) {
		d := db()
		if d == nil {
			return nil, false, errNotConnected
		}
		rows, more, err := List(ctx, d, before, limit)
		if err != nil {
			return nil, false, err
		}
		out := make([]actuation.AuditRecord, len(rows))
		for i, r := range rows {
			out[i] = actuation.AuditRecord{ID: strconv.FormatInt(r.ID, 10), At: r.RecordedAt, Actor: r.Actor, Role: actuation.Role(r.Role),
				Origin: r.Origin, Action: r.Action, Target: r.Target, Status: r.Status, Detail: r.Detail}
		}
		return out, more, nil
	})
}
