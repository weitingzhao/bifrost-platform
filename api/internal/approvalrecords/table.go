package approvalrecords

import (
	"context"
	"encoding/json"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
)

// storeLock is held for the whole of one store write, so two processes (the
// API and the workers, or two pods during a rollout) change the cards one
// after the other, each on the other's result.
const storeLock = "approval_record:store"

// CardTable is the approvals store's table (approvals.Rows).
type CardTable struct{ DB eventlog.DB }

// Load answers the newest document of every card.
func (t CardTable) Load(ctx context.Context) ([]json.RawMessage, error) {
	newest, err := Newest(ctx, t.DB, Approvals)
	if err != nil {
		return nil, err
	}
	return docsOf(newest), nil
}

// Update runs fn on the newest cards under the store lock and writes the
// cards it answers as their next rows, in one transaction.
func (t CardTable) Update(ctx context.Context, fn func([]json.RawMessage) ([]approvals.Approval, []json.RawMessage, error)) error {
	err := eventlog.InTx(ctx, t.DB, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtext($1))`, storeLock); err != nil {
			return err
		}
		newest, err := newestTx(ctx, tx, Approvals)
		if err != nil {
			return err
		}
		cards, docs, err := fn(docsOf(newest))
		if err != nil {
			return err
		}
		rows := make([]Row, len(cards))
		for i, a := range cards {
			rows[i] = Row{ID: a.ID, Number: int64(a.Number), Action: a.Action, Status: a.Status,
				Requester: a.Requester, CreatedAt: a.CreatedAt, Doc: docs[i]}
		}
		_, err = writeTx(ctx, tx, Approvals, rows)
		return err
	})
	return notMigrated(err)
}

func docsOf(newest map[string]Row) []json.RawMessage {
	out := make([]json.RawMessage, 0, len(newest))
	for _, r := range newest {
		out = append(out, r.Doc)
	}
	return out
}
