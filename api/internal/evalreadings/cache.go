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

	"github.com/jackc/pgx/v5/pgxpool"
	"golang.org/x/sync/singleflight"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// A finished window reads the same every time, so its readings are kept and
// served again instead of recomputed. A readout that left commits unread keeps
// for cachePartial: the background reads fill the trailer cache, and the next
// readout after that counts them. Each readout reads up to hundreds of commits
// from Gitea; recomputed every minute in four processes while Gitea was slow,
// partial readouts stayed partial and the readouts held Gitea at 3.6 cores,
// timing out every landing (incident 2026-12-05 09:00 CT). Requests for the same window at the
// same time share one computation.
//
// A complete readout past cacheFull is still served, at once, while one
// background computation replaces it (up to cacheStale): late records (a
// commit's trailers, owner_said up to 48 hours on) still reach it within the
// hour, and no reader waits the 5 to 9 seconds a cold readout takes. A request
// that skips steps (wanted.go) is served from the whole readout of the same
// window when that one is kept.
const (
	cacheFull    = time.Hour
	cachePartial = 5 * time.Minute
	cacheStale   = 25 * time.Hour
	cacheMax     = 64
	// computeBudget bounds a shared computation; it does not end when the
	// request that started it goes away, so the requests waiting on it still
	// get an answer. It starts once the computation has a slot.
	computeBudget = 30 * time.Second
	// computeSlots is how many readouts one process computes at once (Cache);
	// the others wait. After a release every page asks of an empty cache: computed all at
	// once, the readouts slowed each other past the budget, each was thrown
	// away and begun again, and nothing was kept for a minute or more (40
	// answers 502 in the hour to 2026-12-10 17:25 CT).
	computeSlots = 2
)

type cacheEntry struct {
	list     []Reading
	until    time.Time
	complete bool
}

type resultCache struct {
	mu      sync.Mutex
	m       map[string]cacheEntry
	flight  singleflight.Group
	now     func() time.Time
	budget  time.Duration
	slots   chan struct{} // one token per computation running
	rows    *sharedMemo
	running map[string]bool // keys being computed or waiting for a slot
	compute func(context.Context, eventlog.DB, Prom, Lookups, Window) ([]Reading, bool, error)
}

func newResultCache(now func() time.Time) *resultCache {
	return &resultCache{m: map[string]cacheEntry{}, now: now, budget: computeBudget, slots: make(chan struct{}, computeSlots),
		rows: &sharedMemo{}, running: map[string]bool{}, compute: computeTracked}
}

// Cache is the kept readouts of one process: every reader that is given the
// same one (Lookups.Cache) shares its readouts, its computeSlots and the
// ledger rows read. The readout, the two last-day lookups and the series each
// had their own, and after a release computed the same windows side by side
// on a pool of four connections.
type Cache struct{ c *resultCache }

// NewCache is a process's Cache.
func NewCache() *Cache { return &Cache{c: newResultCache(time.Now)} }

// cacheFor is the Cache lk carries, or a new one on the clock now.
func cacheFor(lk Lookups, now func() time.Time) *resultCache {
	if lk.Cache != nil {
		return lk.Cache.c
	}
	return newResultCache(now)
}

// sharedMemoFor is how long computations share one memo of ledger rows: the
// minutes after a start, when every window is computed.
const sharedMemoFor = 2 * time.Minute

// sharedMemo is the memo of ledger rows the computations of one process share.
type sharedMemo struct {
	mu sync.Mutex
	m  *ledgerMemo
}

// get is the memo in use, or a new one whose reads span the 14 days to win's
// end: the last week and the one before, which the pages ask together.
func (s *sharedMemo) get(win Window) *ledgerMemo {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.m == nil {
		m := newLedgerMemo(Window{From: minTime(win.From, win.To.AddDate(0, 0, -14)), To: win.To})
		s.m = m
		time.AfterFunc(sharedMemoFor, func() {
			s.mu.Lock()
			defer s.mu.Unlock()
			if s.m == m {
				s.m = nil
			}
		})
	}
	return s.m
}

// readings answers win's readings from the cache or computes them once.
// The list returned is the caller's own copy.
func (c *resultCache) readings(ctx context.Context, d eventlog.DB, p Prom, lk Lookups, win Window) ([]Reading, error) {
	base := baseKey(win)
	key := base + skippedSteps(ctx)
	c.mu.Lock()
	now := c.now()
	e, ok := c.m[key]
	if !ok || !now.Before(e.until) {
		// The whole readout of the window holds every reading a narrower request asks for.
		if whole, wok := c.m[base]; wok && key != base && (now.Before(whole.until) || whole.complete) {
			e, ok, key = whole, true, base
		} else if !ok && c.running[base] {
			// So does the one being computed: wait for that one.
			key = base
		}
	}
	c.mu.Unlock()
	if ok && now.Before(e.until) {
		return slices.Clone(e.list), nil
	}
	// A partial readout past cachePartial is served too, for up to cacheFull,
	// while it is computed again: the warm's readouts of a fresh process are
	// partial for some minutes, and a reader then waited the whole cold
	// readout (7.8 s on PROD 5e7da519, 2026-12-05) for a few commits more.
	if ok && pooled(d) && (e.complete || now.Before(e.until.Add(cacheFull))) {
		rctx := ctx
		if key == base {
			// The whole readout is refreshed whole: the narrow request's skipped steps must not reach it.
			rctx = context.Background()
		}
		c.refresh(rctx, key, d, p, lk, win)
		return slices.Clone(e.list), nil
	}
	rctx := ctx
	if key == base {
		// A narrow request waiting for the whole readout must not make it narrow.
		rctx = context.Background()
	}
	ch := c.flight.DoChan(key, func() (any, error) { return c.computeAndStore(rctx, key, d, p, lk, win) })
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

// pooled reports whether d gives each transaction a connection of its own (a
// pool). One connection serves one caller at a time: pgx panics with "slow
// write timer already active" when two goroutines use it at once, so the reads
// that run beside a request (warm, the refresh of a kept readout) run only on a
// pool; on one connection a stale readout is computed again in the request.
//
// The server hands its routes the runtime's database before it is connected
// (runtimedb.Late): a pool once Ready. Taken for one connection, it kept the
// API process from warming and from serving a kept readout while refreshing,
// so the first reader there waited 7.9 s (PROD 80b04bec, 2026-12-05).
func pooled(d eventlog.DB) bool {
	if _, ok := d.(interface {
		Acquire(context.Context) (*pgxpool.Conn, error)
	}); ok {
		return true
	}
	late, ok := d.(lateDB)
	return ok && late.Ready()
}

// lateDB is a database that becomes a pool once connected (runtimedb.Late).
type lateDB interface{ Ready() bool }

// notYet reports a database that is not connected yet: warm waits for it.
func notYet(d eventlog.DB) bool {
	late, ok := d.(lateDB)
	return ok && !late.Ready()
}

// refresh starts one background computation of key unless one is running.
func (c *resultCache) refresh(ctx context.Context, key string, d eventlog.DB, p Prom, lk Lookups, win Window) {
	c.flight.DoChan(key, func() (any, error) { return c.computeAndStore(ctx, key, d, p, lk, win) })
}

func (c *resultCache) computeAndStore(ctx context.Context, key string, d eventlog.DB, p Prom, lk Lookups, win Window) (any, error) {
	c.mu.Lock()
	c.running[key] = true
	c.mu.Unlock()
	defer func() {
		c.mu.Lock()
		delete(c.running, key)
		c.mu.Unlock()
	}()
	c.slots <- struct{}{}
	defer func() { <-c.slots }()
	// A computation that ended while this one waited has already stored the
	// same readings, or the whole readout of the window that holds them: take
	// those instead of computing again.
	c.mu.Lock()
	for _, k := range []string{key, baseKey(win)} {
		if e, ok := c.m[k]; ok && c.now().Before(e.until) {
			c.mu.Unlock()
			return e.list, nil
		}
	}
	c.mu.Unlock()
	cctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), c.budget)
	defer cancel()
	list, complete, err := c.compute(withLedgerMemo(cctx, c.rows.get(win)), d, p, lk, win)
	if err != nil {
		return nil, err
	}
	keep := cachePartial
	if complete {
		keep = cacheFull
	}
	c.store(key, cacheEntry{list: list, until: c.now().Add(keep), complete: complete})
	return list, nil
}

// warm computes the whole readout of each of wins() in the background once
// the ledger is connected, so the first reader after a start does not pay for
// a cold readout (5 to 9 s a window). A readout without the ledger would be
// kept as if it were whole, so none is computed until db() answers. A fresh
// process has read no commit message yet and its first readouts are partial
// (unread commits, kept a minute); the reads go on in the background, so warm
// computes again until every readout is whole, each time in place of the
// partial one kept, every warmEvery at most warmTries times. After that it
// looks every warmKeepEvery and computes only a window not kept whole: the
// windows move at midnight in Zone, and the first reader of the new day
// would otherwise wait for the cold readout (CI page, 2026-12-05).
func (c *resultCache) warm(db func() eventlog.DB, prom func() Prom, lk Lookups, wins func() []Window) {
	if db == nil {
		return
	}
	every, tries, keep := warmEvery, warmTries, warmKeepEvery
	safego.Go("evalreadings.warm", func() {
		for i := 0; ; i++ {
			switch {
			case i == 0:
			case i < tries:
				time.Sleep(every)
			default:
				time.Sleep(keep)
			}
			d := db()
			// Connected seconds after the start; the first requests come as soon.
			for wait := warmPoll; d == nil || notYet(d); d = db() {
				time.Sleep(wait)
				wait = min(2*wait, time.Second)
			}
			if !pooled(d) {
				return
			}
			var p Prom
			if prom != nil {
				p = prom()
			}
			// Fast retries are for a window with no readout yet; a partial
			// one is served and refreshed on its own, and recomputed here
			// only on the slow pace (incident 2026-12-05 09:00 CT).
			var failed atomic.Bool
			var wg sync.WaitGroup
			for _, w := range wins() {
				if c.whole(w) {
					continue
				}
				if i < tries && c.has(w) {
					continue
				}
				c.dropPartial(w)
				wg.Add(1)
				safego.Go("evalreadings.warm.window", func() {
					defer wg.Done()
					if _, err := c.readings(context.Background(), d, p, lk, w); err != nil || !c.has(w) {
						failed.Store(true)
					}
				})
			}
			wg.Wait()
			if !failed.Load() && i < tries {
				i = tries - 1
			}
		}
	})
}

// warmEvery and warmTries pace warm until every window has a readout, then
// warmKeepEvery (variables so a test need not wait).
var warmEvery, warmTries, warmKeepEvery = 30 * time.Second, 20, 10 * time.Minute

// warmPoll is the first wait of warm for the ledger to connect.
const warmPoll = 100 * time.Millisecond

// whole reports whether the whole readout of w is kept and complete.
func (c *resultCache) whole(w Window) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.m[baseKey(w)]
	return ok && e.complete
}

// has reports whether any whole readout of w is kept, complete or partial.
func (c *resultCache) has(w Window) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	_, ok := c.m[baseKey(w)]
	return ok
}

// dropPartial forgets w's whole readout when it is partial, so the next
// readings computes it again instead of serving the kept partial one.
func (c *resultCache) dropPartial(w Window) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if e, ok := c.m[baseKey(w)]; ok && !e.complete {
		delete(c.m, baseKey(w))
	}
}

// baseKey is the cache key of w's whole readout; a narrower request's key adds its skipped steps.
func baseKey(w Window) string {
	return strconv.FormatInt(w.From.Unix(), 10) + "-" + strconv.FormatInt(w.To.Unix(), 10) + "/"
}

func (c *resultCache) store(key string, e cacheEntry) {
	c.mu.Lock()
	defer c.mu.Unlock()
	now := c.now()
	for k, v := range c.m {
		if !now.Before(v.until) && (!v.complete || !now.Before(v.until.Add(cacheStale))) {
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
	unread      atomic.Int64
	seatsUnread atomic.Bool // the readings by seat have no value (withoutSeats)
	// commitsUnread: the readings by agent commit have no value (readCommits).
	commitsUnread atomic.Bool
	ledger, prom  atomic.Int64 // nanoseconds each part took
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
	return list, unread == 0 && failed == 0 && !st.seatsUnread.Load() && !st.commitsUnread.Load(), err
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
