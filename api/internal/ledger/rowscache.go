package ledger

import (
	"context"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/singleflight"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// RowsCache keeps the ledger's rows between page reads, for as long as no
// entry is written. Each page asks the database only whether the rows it
// keeps are still all there are (eventlog.Mark), so a page never reads an
// entry older than one read on its own. PROD 2026-12-11: every page read
// all 3989 rows (about 10 MB) again, and the Lobby opens ten pages at once on
// a pool of four connections.
//
// The rows are shared by every reader: fold builds its own versions from
// them and nothing writes to them.
type RowsCache struct {
	mu     sync.Mutex
	mark   eventlog.Mark
	rows   []eventlog.Row
	kept   bool
	flight singleflight.Group
}

// rowsLoadFor bounds one load, which goes on without the page that asked.
const rowsLoadFor = 30 * time.Second

// read answers the ledger's rows, oldest first.
func (c *RowsCache) read(ctx context.Context, db eventlog.DB) ([]eventlog.Row, error) {
	var mark eventlog.Mark
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		mark, err = eventlog.MarkOf(ctx, tx, EventType)
		return err
	}); err != nil {
		return nil, err
	}
	if rows, ok := c.at(mark); ok {
		return rows, nil
	}
	// One load per mark: the rows it reads are the mark's or newer.
	ch := c.flight.DoChan(fmt.Sprint(mark), func() (any, error) {
		lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), rowsLoadFor)
		defer cancel()
		var rows []eventlog.Row
		if err := eventlog.InTx(lctx, db, func(tx pgx.Tx) error {
			var err error
			rows, err = eventlog.OfType(lctx, tx, EventType, time.Time{}, time.Now().Add(time.Hour))
			return err
		}); err != nil {
			return nil, err
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		c.mark, c.rows, c.kept = mark, rows, true
		return rows, nil
	})
	select {
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return res.Val.([]eventlog.Row), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (c *RowsCache) at(mark eventlog.Mark) ([]eventlog.Row, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.rows, c.kept && c.mark == mark
}
