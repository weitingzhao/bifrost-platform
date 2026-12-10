// Package approvalrecords writes the approval cards and the questions to the
// Owner as rows (TD-602, migration 0056): one row per version of a record,
// append only. A record whose doc equals its newest row's is not written
// again, so writing every record at start and every changed one after each
// store write keeps the rows equal to the store without duplicates.
package approvalrecords

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Row is one record as written: the fields reads filter on, and the record.
type Row struct {
	ID        string
	Number    int64
	Action    string
	Status    string
	Requester string
	CreatedAt time.Time
	Doc       json.RawMessage
}

// ErrNotMigrated is a database without migration 0056.
var ErrNotMigrated = errors.New("approvalrecords: the database has no record tables (migration 0056)")

// Kind names a table and how a row goes in.
type Kind struct {
	table, idColumn, lock string
	insert                string
}

// The two kinds of record.
var (
	Approvals = Kind{table: "agentrt.approval_record", idColumn: "approval_id", lock: "approval_record:",
		insert: `INSERT INTO agentrt.approval_record (approval_id, version, number, action, status, requester, created_at, doc)
		  VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`}
	Questions = Kind{table: "agentrt.question_record", idColumn: "question_id", lock: "question_record:",
		insert: `INSERT INTO agentrt.question_record (question_id, version, status, created_at, doc)
		  VALUES ($1, $2, $3, $4, $5::jsonb)`}
)

// Write appends each row whose doc differs from its record's newest row, as
// the next version, in one transaction. It answers how many it wrote.
func Write(ctx context.Context, db eventlog.DB, k Kind, rows []Row) (int, error) {
	written := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		written, err = writeTx(ctx, tx, k, rows)
		return err
	})
	return written, notMigrated(err)
}

// writeTx is Write inside the caller's transaction.
func writeTx(ctx context.Context, tx pgx.Tx, k Kind, rows []Row) (int, error) {
	written := 0
	for _, r := range rows {
		if r.ID == "" || len(r.Doc) == 0 {
			return 0, fmt.Errorf("approvalrecords: a row needs an id and a doc")
		}
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, k.lock+r.ID); err != nil {
			return 0, err
		}
		var version int
		var same bool
		err := tx.QueryRow(ctx, `SELECT version, doc = $2::jsonb FROM `+k.table+` WHERE `+k.idColumn+` = $1
		  ORDER BY version DESC LIMIT 1`, r.ID, string(r.Doc)).Scan(&version, &same)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			version = 0
		case err != nil:
			return 0, err
		case same:
			continue
		}
		if k.table == Approvals.table {
			_, err = tx.Exec(ctx, k.insert, r.ID, version+1, r.Number, r.Action, r.Status, r.Requester, r.CreatedAt, string(r.Doc))
		} else {
			_, err = tx.Exec(ctx, k.insert, r.ID, version+1, r.Status, r.CreatedAt, string(r.Doc))
		}
		if err != nil {
			return 0, err
		}
		written++
	}
	return written, nil
}

func notMigrated(err error) error {
	var pg *pgconn.PgError
	if errors.As(err, &pg) && pg.Code == "42P01" {
		return ErrNotMigrated
	}
	return err
}

// Newest answers each record's newest row: id -> (status, doc).
func Newest(ctx context.Context, db eventlog.DB, k Kind) (map[string]Row, error) {
	var out map[string]Row
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		out, err = newestTx(ctx, tx, k)
		return err
	})
	if err != nil {
		return nil, notMigrated(err)
	}
	return out, nil
}

func newestTx(ctx context.Context, tx pgx.Tx, k Kind) (map[string]Row, error) {
	out := map[string]Row{}
	// The newest versions are picked from the primary key alone, so only their
	// docs are read: sorting every version's doc spilled 26 MB of temporary
	// files a call once one card had 5774 versions (5-approvals/I63).
	rows, err := tx.Query(ctx, `SELECT r.`+k.idColumn+`, r.status, r.doc::text
	  FROM (SELECT `+k.idColumn+`, max(version) AS version FROM `+k.table+` GROUP BY `+k.idColumn+`) n
	  JOIN `+k.table+` r USING (`+k.idColumn+`, version)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var r Row
		var doc string
		if err := rows.Scan(&r.ID, &r.Status, &doc); err != nil {
			return nil, err
		}
		r.Doc = json.RawMessage(doc)
		out[r.ID] = r
	}
	return out, rows.Err()
}
