package planstore

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/sync/singleflight"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// ConclusionCache keeps what NewestConclusions answers between reads, for as
// long as its writers store no verify artifact: each read asks the database
// only for their count and newest time, and scans the bodies again when
// either moved. The zero value is ready. The maps it answers are shared: read
// them, do not write to them.
type ConclusionCache struct {
	mu     sync.Mutex
	m      map[string]keptConclusions
	flight singleflight.Group
}

type keptConclusions struct {
	mark conclusionMark
	all  map[string]Conclusion
}

type conclusionMark struct {
	count  int64
	newest time.Time
}

// conclusionKinds bounds the (kind, writers) pairs kept: a page asks for two,
// and the writers change only with the roster.
const conclusionKinds = 8

// conclusionLoadFor bounds one scan, which goes on without its reader.
const conclusionLoadFor = 30 * time.Second

// Newest is NewestConclusions.
func (c *ConclusionCache) Newest(ctx context.Context, db eventlog.DB, kind string) (map[string]Conclusion, error) {
	return c.NewestBy(ctx, db, kind, auditors())
}

// NewestBy is NewestConclusionsBy.
func (c *ConclusionCache) NewestBy(ctx context.Context, db eventlog.DB, kind string, who []string) (map[string]Conclusion, error) {
	if len(who) == 0 {
		return map[string]Conclusion{}, nil
	}
	var mark conclusionMark
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*), coalesce(max(created_at), 'epoch') FROM agentrt.artifact
		  WHERE artifact_kind = 'verify' AND created_by_actor_id = ANY($1)`, who).Scan(&mark.count, &mark.newest)
	})
	if err != nil {
		return nil, err
	}
	key := kind + "\x00" + strings.Join(who, "\x00")
	c.mu.Lock()
	kept, ok := c.m[key]
	c.mu.Unlock()
	if ok && kept.mark.count == mark.count && kept.mark.newest.Equal(mark.newest) {
		return kept.all, nil
	}
	ch := c.flight.DoChan(fmt.Sprintf("%s\x00%d\x00%d", key, mark.count, mark.newest.UnixNano()), func() (any, error) {
		lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), conclusionLoadFor)
		defer cancel()
		all, err := NewestConclusionsBy(lctx, db, kind, who)
		if err != nil {
			return nil, err
		}
		c.mu.Lock()
		defer c.mu.Unlock()
		if _, seen := c.m[key]; c.m == nil || !seen && len(c.m) >= conclusionKinds {
			c.m = map[string]keptConclusions{}
		}
		c.m[key] = keptConclusions{mark: mark, all: all}
		return all, nil
	})
	select {
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return res.Val.(map[string]Conclusion), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}
