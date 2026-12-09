package coord

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/observe"
)

// ReadLetters reads the letters and the latest status report of each actor
// since the given time, for the Bus page's picture of the team
// (observe.Handler.Letters). The messages are this package's table; the
// picture is foundation's and reads them through this, not by SQL of its own
// (LAW-10).
func ReadLetters(ctx context.Context, db observe.Querier, since time.Time) ([]observe.Letter, map[string]time.Time, error) {
	rows, err := db.Query(ctx, `SELECT from_actor_id, to_actor_id, created_at, acked_at, message_kind FROM agentrt.message
	  WHERE created_at >= $1 ORDER BY created_at LIMIT 20000`, since)
	if err != nil {
		return nil, nil, fmt.Errorf("observe: letters: %w", err)
	}
	defer rows.Close()
	var letters []observe.Letter
	status := map[string]time.Time{}
	for rows.Next() {
		var l observe.Letter
		if err := rows.Scan(&l.From, &l.To, &l.At, &l.Acked, &l.Kind); err != nil {
			return nil, nil, err
		}
		if l.To == observe.StatusBoard {
			if l.At.After(status[l.From]) {
				status[l.From] = l.At
			}
			continue
		}
		letters = append(letters, l)
	}
	return letters, status, rows.Err()
}

// LettersAbout is the body artifacts of the letters on task, or on mission
// when task is "", for a search of the artifacts: another domain reads the
// mailbox's table through this, not by SQL of its own (LAW-10).
func LettersAbout(ctx context.Context, db eventlog.DB, task, mission string) (ids []string, err error) {
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, qerr := tx.Query(ctx, `SELECT DISTINCT body_artifact_id FROM agentrt.message
		  WHERE ($1 <> '' AND task_id = $1) OR ($1 = '' AND $2 <> '' AND mission_id = $2)`, task, mission)
		if qerr != nil {
			return qerr
		}
		ids, qerr = pgx.CollectRows(rows, pgx.RowTo[string])
		return qerr
	})
	if err != nil {
		return nil, fmt.Errorf("coord: letters about: %w", err)
	}
	return ids, nil
}
