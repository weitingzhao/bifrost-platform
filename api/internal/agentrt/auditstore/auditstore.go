// Package auditstore keeps the platform's audit records as rows of
// agentrt.audit_record (TD-602): one row per record, appended, read newest
// first.
package auditstore

import (
	"context"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Row is one audit record as stored.
type Row struct {
	ID         int64
	RecordedAt time.Time
	Process    string
	Actor      string
	Role       string
	Origin     string
	Action     string
	Target     string
	Status     string
	Detail     string
}

// Insert appends one record. Process names the writer (api, workers).
func Insert(ctx context.Context, db eventlog.DB, r Row) error {
	if r.Process == "" || r.Action == "" {
		return errors.New("auditstore: a record names its process and action")
	}
	if r.Origin == "" {
		r.Origin = "unknown"
	}
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO agentrt.audit_record
		  (recorded_at, process, actor, role, origin, action, target, status, detail)
		  VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
			r.RecordedAt, r.Process, clip(r.Actor, 128), clip(r.Role, 32), r.Origin, clip(r.Action, 200),
			clip(r.Target, 1000), clip(r.Status, 64), clip(r.Detail, 4000))
		return err
	})
}

// List reads up to limit records newest first, before the record id given
// (0: from the newest). more is true when older records remain.
func List(ctx context.Context, db eventlog.DB, before int64, limit int) (rows []Row, more bool, err error) {
	if limit <= 0 || limit > 1000 {
		return nil, false, errors.New("auditstore: limit is 1 to 1000")
	}
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows = rows[:0]
		q, qerr := tx.Query(ctx, `SELECT record_id, recorded_at, process, actor, role, origin, action, target, status, detail
		  FROM agentrt.audit_record WHERE ($1 = 0 OR record_id < $1)
		  ORDER BY record_id DESC LIMIT $2`, before, limit+1)
		if qerr != nil {
			return qerr
		}
		defer q.Close()
		for q.Next() {
			var r Row
			if qerr = q.Scan(&r.ID, &r.RecordedAt, &r.Process, &r.Actor, &r.Role, &r.Origin, &r.Action, &r.Target, &r.Status, &r.Detail); qerr != nil {
				return qerr
			}
			rows = append(rows, r)
		}
		return q.Err()
	})
	if err != nil {
		return nil, false, err
	}
	if len(rows) > limit {
		rows, more = rows[:limit], true
	}
	return rows, more, nil
}

// clip cuts s to at most n bytes on a rune boundary, as the table's checks
// require.
func clip(s string, n int) string {
	if len(s) <= n {
		return s
	}
	cut := n
	for cut > 0 && (s[cut]&0xC0) == 0x80 {
		cut--
	}
	return s[:cut]
}
