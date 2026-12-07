package ledger

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// StructureAt is the ledger's structure as it stood at at: each entry's
// newest version written before at, run through structure. It depends on
// the written versions only (open is dropped and handed_to, never a computed
// state), so a past instant reads the same whenever it is asked; the
// evaluation readings ledger_wait_cycles and ledger_waits_unowned read it at
// a window's end.
func (rt Routes) StructureAt(ctx context.Context, at time.Time) (Structure, error) {
	var rows []eventlog.Row
	err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		var err error
		rows, err = eventlog.OfType(ctx, tx, EventType, time.Time{}, at)
		return err
	})
	if err != nil {
		return Structure{}, err
	}
	latest, all := fold(rows)
	return structure(latest, all, at), nil
}
