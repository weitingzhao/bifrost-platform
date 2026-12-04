package evalreadings

import (
	"context"
	"log/slog"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/sync/singleflight"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A finished window reads the same every time, so its readings are kept and
// served again instead of recomputed. A readout that left commits unread keeps
// only briefly: the background reads fill the trailer cache, and the next
// readout after cachePartial counts them. Requests for the same window at the
// same time share one computation.
const (
	cacheFull    = time.Hour
	cachePartial = time.Minute
	cacheMax     = 64
	// computeBudget bounds a shared computation; it does not end when the
	// request that started it goes away, so the requests waiting on it still
	// get an answer.
	computeBudget = 15 * time.Second
)

type cacheEntry struct {
	list  []Reading
	until time.Time
}

type resultCache struct {
	mu      sync.Mutex
	m       map[string]cacheEntry
	flight  singleflight.Group
	now     func() time.Time
	compute func(context.Context, eventlog.DB, Prom, Lookups, Window) ([]Reading, bool, error)
}

func newResultCache(now func() time.Time) *resultCache {
	return &resultCache{m: map[string]cacheEntry{}, now: now, compute: computeTracked}
}

// readings answers win's readings from the cache or computes them once.
// The list returned is the caller's own copy.
func (c *resultCache) readings(ctx context.Context, d eventlog.DB, p Prom, lk Lookups, win Window) ([]Reading, error) {
	key := strconv.FormatInt(win.From.Unix(), 10) + "-" + strconv.FormatInt(win.To.Unix(), 10) + "/" + skippedSteps(ctx)
	c.mu.Lock()
	if e, ok := c.m[key]; ok && c.now().Before(e.until) {
		c.mu.Unlock()
		return slices.Clone(e.list), nil
	}
	c.mu.Unlock()
	ch := c.flight.DoChan(key, func() (any, error) {
		// A flight that ended between the look above and this one has
		// already stored its readings: take them instead of computing again.
		c.mu.Lock()
		if e, ok := c.m[key]; ok && c.now().Before(e.until) {
			c.mu.Unlock()
			return e.list, nil
		}
		c.mu.Unlock()
		cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), computeBudget)
		defer cancel()
		list, complete, err := c.compute(cctx, d, p, lk, win)
		if err != nil {
			return nil, err
		}
		keep := cachePartial
		if complete {
			keep = cacheFull
		}
		c.store(key, cacheEntry{list: list, until: c.now().Add(keep)})
		return list, nil
	})
	select {
	case res := <-ch:
		if res.Err != nil {
			return nil, res.Err
		}
		return slices.Clone(res.Val.([]Reading)), nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

func (c *resultCache) store(key string, e cacheEntry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for k, v := range c.m {
		if !now.Before(v.until) {
			delete(c.m, k)
		}
	}
	if len(c.m) >= cacheMax {
		oldest := ""
		for k, v := range c.m {
			if oldest == "" || v.until.Before(c.m[oldest].until) {
				oldest = k
			}
		}
		delete(c.m, oldest)
	}
	c.m[key] = e
}

// readoutStats counts, for one readout, the commits whose trailers were not
// read in time (trailersOf adds to it when the context carries one) and how
// long the ledger and Prometheus parts took.
type readoutStats struct {
	unread       atomic.Int64
	ledger, prom atomic.Int64 // nanoseconds each part took
}

type statsKey struct{}

func statsOf(ctx context.Context) *readoutStats {
	s, _ := ctx.Value(statsKey{}).(*readoutStats)
	return s
}

// computeTracked runs Compute and says whether every commit it needed was
// read (complete), logging how long the ledger and Prometheus parts took.
func computeTracked(ctx context.Context, d eventlog.DB, p Prom, lk Lookups, win Window) ([]Reading, bool, error) {
	st := &readoutStats{}
	ctx = context.WithValue(ctx, statsKey{}, st)
	start := time.Now()
	list, err := Compute(ctx, d, p, lk, win)
	unread := st.unread.Load()
	failed := queryFailures(list)
	slog.Info("evalreadings: computed", "from", win.From, "to", win.To, "readings", len(list),
		"unread_commits", unread, "prom_failed", failed, "seconds", time.Since(start).Seconds(),
		"ledger_seconds", time.Duration(st.ledger.Load()).Seconds(), "prom_seconds", time.Duration(st.prom.Load()).Seconds(), "err", err)
	return list, unread == 0 && failed == 0, err
}

// queryFailures counts readings left unmeasured because a Prometheus query
// failed (a timeout, mostly); such a readout is kept only cachePartial, so the
// next readout asks again instead of serving the gap for an hour.
func queryFailures(list []Reading) int {
	n := 0
	for _, r := range list {
		if strings.HasPrefix(r.Note, "Prometheus query failed") {
			n++
		}
	}
	return n
}
