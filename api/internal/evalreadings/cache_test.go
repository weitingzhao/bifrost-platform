package evalreadings

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// poolDB stands for a pool: the cache refreshes a kept readout in the background only on one.
type poolDB struct{}

func (poolDB) BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error) { return nil, nil }
func (poolDB) Acquire(context.Context) (*pgxpool.Conn, error)         { return nil, nil }

// Origin: the Console's 7-day comparison (13 readings, compare=1) answered 502 on 87 of 102 requests over the day
// to 2026-12-02 09:30 Chicago, each request recomputing both whole windows past the 15-second budget, and the page
// sending each request twice. A finished window is now computed once and served from the cache.

func stubCache(now *time.Time, complete bool, calls *atomic.Int32, gate chan struct{}) *resultCache {
	c := newResultCache(func() time.Time { return *now })
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		if gate != nil {
			<-gate
		}
		return []Reading{{Name: "a", Window: w}, {Name: "b", Window: w}}, complete, nil
	}
	return c
}

func TestCacheServesFinishedWindowOnce(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, true, &calls, nil)
	win := ClosedWindow(now, 7)
	first, err := c.readings(context.Background(), nil, nil, Lookups{}, win)
	if err != nil || len(first) != 2 {
		t.Fatalf("first = %v, %v", first, err)
	}
	first[0].Name = "changed by the caller"
	again, _ := c.readings(context.Background(), nil, nil, Lookups{}, win)
	if calls.Load() != 1 {
		t.Fatalf("computed %d times, want 1", calls.Load())
	}
	if again[0].Name != "a" {
		t.Fatalf("a caller's change reached the cache: %q", again[0].Name)
	}
	// Another window is its own entry.
	if _, err := c.readings(context.Background(), nil, nil, Lookups{}, ClosedWindow(win.From, 7)); err != nil || calls.Load() != 2 {
		t.Fatalf("previous window: calls %d, err %v", calls.Load(), err)
	}
	now = now.Add(cacheFull)
	stale, _ := c.readings(context.Background(), poolDB{}, nil, Lookups{}, win)
	if len(stale) != 2 {
		t.Fatalf("past cacheFull the kept readout is served: %v", stale)
	}
	waitCalls(t, &calls, 3)
}

func waitCalls(t *testing.T, calls *atomic.Int32, want int32) {
	t.Helper()
	for i := 0; i < 200 && calls.Load() < want; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	if calls.Load() != want {
		t.Fatalf("computed %d times in all, want %d", calls.Load(), want)
	}
}

// 2026-12-04, the ledger's progress page: after each PROD release and every hour the first reader of a finished
// window waited 5 to 9 seconds for a cold readout (laneReadings 4.4 s, wallBlockReadings 4.8 s) and the page timed
// out. A complete readout past cacheFull is now served at once while one background computation replaces it; a
// narrower request (named readings, steps skipped) is served from the whole readout of the window.
func TestCacheServesStaleWhileOneRefreshRuns(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	gate := make(chan struct{})
	c := stubCache(&now, true, &calls, nil)
	win := ClosedWindow(now, 1)
	_, _ = c.readings(context.Background(), poolDB{}, nil, Lookups{}, win)
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		<-gate
		return []Reading{{Name: "fresh", Window: w}}, true, nil
	}
	now = now.Add(cacheFull + time.Minute)
	for i := 0; i < 3; i++ {
		got, err := c.readings(context.Background(), poolDB{}, nil, Lookups{}, win)
		if err != nil || got[0].Name != "a" {
			t.Fatalf("stale read %d: %v %v", i, got, err)
		}
	}
	close(gate)
	waitCalls(t, &calls, 2)
	for i := 0; i < 200; i++ {
		if got, _ := c.readings(context.Background(), poolDB{}, nil, Lookups{}, win); got[0].Name == "fresh" {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatal("the refreshed readout never replaced the stale one")
}

func TestCacheNarrowRequestUsesWholeReadout(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, true, &calls, nil)
	win := ClosedWindow(now, 1)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	narrow := withWanted(context.Background(), map[string]bool{"a": true})
	if skippedSteps(narrow) == "" {
		t.Skip("naming one reading skips no step here")
	}
	if got, _ := c.readings(narrow, nil, nil, Lookups{}, win); len(got) != 2 || calls.Load() != 1 {
		t.Fatalf("narrow request recomputed: calls %d, got %v", calls.Load(), got)
	}
}

// 2026-12-05 CI ci-platform-6xjjd: the start-up warm and a request computed at once on the one connection a server
// test hands the ledger (TestRuleApproveOnTheRealPath), and pgx panicked "slow write timer already active". On a
// single connection nothing is computed in the background: a stale readout is computed again in the request.
func TestCacheSingleConnectionComputesInTheRequest(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, true, &calls, nil)
	win := ClosedWindow(now, 1)
	var conn eventlog.DB = &pgx.Conn{}
	c.warm(func() eventlog.DB { return conn }, nil, Lookups{}, func() []Window { return []Window{win} })
	time.Sleep(20 * time.Millisecond)
	if calls.Load() != 0 {
		t.Fatalf("warm computed on a single connection: %d", calls.Load())
	}
	_, _ = c.readings(context.Background(), conn, nil, Lookups{}, win)
	now = now.Add(cacheFull + time.Minute)
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		return []Reading{{Name: "fresh", Window: w}}, true, nil
	}
	if got, _ := c.readings(context.Background(), conn, nil, Lookups{}, win); got[0].Name != "fresh" || calls.Load() != 2 {
		t.Fatalf("stale on one connection: got %v, calls %d", got, calls.Load())
	}
}

// A partial readout is not served past cachePartial: the next read computes again.
func TestCachePartialIsNotServedStale(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, false, &calls, nil)
	win := ClosedWindow(now, 1)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	now = now.Add(cachePartial + time.Second)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	if calls.Load() != 2 {
		t.Fatalf("partial past cachePartial computed %d times, want 2", calls.Load())
	}
}

func TestCachePartialReadoutKeepsBriefly(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, false, &calls, nil)
	win := ClosedWindow(now, 7)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	now = now.Add(cachePartial / 2)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	if calls.Load() != 1 {
		t.Fatalf("within cachePartial computed %d times, want 1", calls.Load())
	}
	now = now.Add(cachePartial)
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	if calls.Load() != 2 {
		t.Fatalf("after cachePartial computed %d times, want 2", calls.Load())
	}
}

func TestCacheSharesOneComputation(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	gate := make(chan struct{})
	c := stubCache(&now, true, &calls, gate)
	win := ClosedWindow(now, 7)
	var wg sync.WaitGroup
	for range 4 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if list, err := c.readings(context.Background(), nil, nil, Lookups{}, win); err != nil || len(list) != 2 {
				t.Errorf("got %v, %v", list, err)
			}
		}()
	}
	for calls.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	close(gate)
	wg.Wait()
	if calls.Load() != 1 {
		t.Fatalf("four requests at once computed %d times, want 1", calls.Load())
	}
}

func TestCacheComputationOutlivesTheFirstRequest(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	gate := make(chan struct{})
	c := stubCache(&now, true, &calls, gate)
	win := ClosedWindow(now, 7)
	ctx, cancel := context.WithCancel(context.Background())
	errc := make(chan error, 1)
	go func() { _, err := c.readings(ctx, nil, nil, Lookups{}, win); errc <- err }()
	for calls.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	cancel()
	if err := <-errc; err == nil {
		t.Fatal("the cancelled request got an answer")
	}
	close(gate)
	list, err := c.readings(context.Background(), nil, nil, Lookups{}, win)
	if err != nil || len(list) != 2 || calls.Load() != 1 {
		t.Fatalf("second request: %v, %v, computed %d times", list, err, calls.Load())
	}
}

// Origin: PROD 2026-12-02 17:52Z, the first cached 7-day readout: ci_queue_p50_seconds and alert_activations hit the
// 10-second Prometheus timeout, and the readout counted as complete (no unread commits), so the gap would have been
// served for cacheFull. A readout with a failed query keeps only cachePartial.
func TestQueryFailuresMakeAReadoutPartial(t *testing.T) {
	ok := []Reading{{Name: "a", Note: "fine"}}
	if queryFailures(ok) != 0 {
		t.Fatal("no failure counted as one")
	}
	failed := append(ok, Reading{Name: "alert_activations", Note: "Prometheus query failed: context deadline exceeded"})
	if queryFailures(failed) != 1 {
		t.Fatal("a failed query was not counted")
	}
}

// 2026-12-05 PROD 80d4e922: the start-up warm's readout was partial (3341 commit messages not read yet, a fresh
// process); a partial readout is now served at once while it refreshes (TestCachePartialIsServedWhileItRefreshes).
// Incident 2026-12-05 09:00 CT: warm recomputed a partial readout every 30 s until whole; with Gitea slow every
// readout stayed partial, four processes held Gitea at 3.6 cores and every landing timed out. warm now computes
// a window once on the fast pace and recomputes a partial one only on the slow pace. Positive control: the slow
// pace recomputes it.
func TestCacheWarmDoesNotRetryAPartialReadoutFast(t *testing.T) {
	defer func(e time.Duration, n int, k time.Duration) { warmEvery, warmTries, warmKeepEvery = e, n, k }(warmEvery, warmTries, warmKeepEvery)
	warmEvery, warmTries, warmKeepEvery = time.Millisecond, 20, 50*time.Millisecond
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := newResultCache(func() time.Time { return now })
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		return []Reading{{Name: "a", Window: w}}, false, nil
	}
	win := ClosedWindow(now, 1)
	var db eventlog.DB = poolDB{}
	c.warm(func() eventlog.DB { return db }, nil, Lookups{}, func() []Window { return []Window{win} })
	time.Sleep(30 * time.Millisecond)
	if calls.Load() != 1 || !c.has(win) {
		t.Fatalf("fast pace computed a partial readout %d times, want 1", calls.Load())
	}
	for i := 0; i < 100 && calls.Load() < 2; i++ {
		time.Sleep(5 * time.Millisecond)
	}
	if calls.Load() < 2 {
		t.Fatal("the slow pace did not recompute the partial readout")
	}
}

// 2026-12-05, CI page first read on PROD (letter m_01M933TZRZXGM323NA44E09N22): days=7&compare=1 waited 9.4 s,
// since warm computed only the last day. warm now computes every window it is given, and once they are whole
// it looks again and computes a window that is new (midnight moved them). Positive control: the last
// assertion, the new window is computed.
func TestCacheWarmKeepsEveryWindowAcrossMidnight(t *testing.T) {
	defer func(e time.Duration, n int, k time.Duration) { warmEvery, warmTries, warmKeepEvery = e, n, k }(warmEvery, warmTries, warmKeepEvery)
	warmEvery, warmTries, warmKeepEvery = time.Millisecond, 3, time.Millisecond
	var mu sync.Mutex
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	var calls atomic.Int32
	c := newResultCache(clock)
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		return []Reading{{Name: "a", Window: w}}, true, nil
	}
	wins := func() []Window {
		week := ClosedWindow(clock(), 7)
		return []Window{ClosedWindow(clock(), 1), week, ClosedWindow(week.From, 7)}
	}
	var db eventlog.DB = poolDB{}
	c.warm(func() eventlog.DB { return db }, nil, Lookups{}, wins)
	waitWhole := func() bool {
		for i := 0; i < 400; i++ {
			all := true
			for _, w := range wins() {
				all = all && c.whole(w)
			}
			if all {
				return true
			}
			time.Sleep(time.Millisecond)
		}
		return false
	}
	if !waitWhole() {
		t.Fatalf("warm left a window cold: %d computations", calls.Load())
	}
	time.Sleep(10 * time.Millisecond)
	if n := calls.Load(); n != 3 {
		t.Fatalf("warm computed %d times for three windows kept whole, want 3", n)
	}
	mu.Lock()
	now = now.Add(24 * time.Hour)
	mu.Unlock()
	if !waitWhole() {
		t.Fatal("after midnight warm did not compute the new windows")
	}
}

// 2026-12-05, same letter: series=day&days=14 computed 14 days on every request (9.2 s cold). The series
// cache computes the whole series once; a request naming readings keeps them from it.
func TestSeriesCacheComputesOnce(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := newSeriesCache(func() time.Time { return now })
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		return []Reading{{Name: "ci_a", Window: w}, {Name: "ci_b", Window: w}}, true, nil
	}
	win := ClosedWindow(now, 14)
	for i := 0; i < 3; i++ {
		if got, err := c.readings(context.Background(), poolDB{}, nil, Lookups{}, win); err != nil || len(got) != 2 {
			t.Fatalf("read %d: %v %v", i, got, err)
		}
	}
	if calls.Load() != 1 || c.budget != 30*time.Second {
		t.Fatalf("computed %d times (want 1), budget %v", calls.Load(), c.budget)
	}
}

// 2026-12-05 PROD 5e7da519 (letter m_01M935T5HBWW7YAKZ2SXVYKZVW): 7 minutes after a start the first reader
// waited 7.8 s: the warm's 7-day readout was partial (one commit unread), past its minute, and was computed again
// in the request. On a pool a partial readout past cachePartial is served while it is computed again; past
// cacheFull more it is not. Positive control: the request after the refresh reads the whole readout.
func TestCachePartialIsServedWhileItRefreshes(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, false, &calls, nil)
	win := ClosedWindow(now, 7)
	var db eventlog.DB = poolDB{}
	_, _ = c.readings(context.Background(), db, nil, Lookups{}, win)
	now = now.Add(cachePartial + time.Second)
	gate := make(chan struct{})
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		<-gate
		calls.Add(1)
		return []Reading{{Name: "whole", Window: w}}, true, nil
	}
	got, err := c.readings(context.Background(), db, nil, Lookups{}, win)
	if err != nil || len(got) == 0 || got[0].Name == "whole" {
		t.Fatalf("the stale partial readout was not served at once: %v %v", got, err)
	}
	close(gate)
	for i := 0; i < 200 && !c.whole(win); i++ {
		time.Sleep(time.Millisecond)
	}
	if got, _ := c.readings(context.Background(), db, nil, Lookups{}, win); got[0].Name != "whole" || calls.Load() != 2 {
		t.Fatalf("after the refresh: %v, %d computations", got, calls.Load())
	}
}

// lateStub is a database that becomes a pool once connected, as runtimedb.Late does.
type lateStub struct{ ready *atomic.Bool }

func (lateStub) BeginTx(context.Context, pgx.TxOptions) (pgx.Tx, error) { return nil, nil }

func (l lateStub) Ready() bool { return l.ready.Load() }

// 2026-12-05 PROD 80b04bec (letter m_01M937NKTCN7JJBE9AEKZBQ8H5): the API process hands the readout the runtime's
// database as runtimedb.Late, which pooled took for one connection, so warm stopped at once there and the first
// reader waited 7.9 s while the workers process, handed the pool itself, was warm. warm now waits for such a
// database to connect and then computes. Positive control: nothing is computed before Ready.
func TestCacheWarmWaitsForALateDatabase(t *testing.T) {
	defer func(e time.Duration, n int) { warmEvery, warmTries = e, n }(warmEvery, warmTries)
	warmEvery, warmTries = time.Millisecond, 50
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, Zone)
	var calls atomic.Int32
	c := stubCache(&now, true, &calls, nil)
	win := ClosedWindow(now, 7)
	ready := &atomic.Bool{}
	var db eventlog.DB = lateStub{ready: ready}
	if pooled(db) {
		t.Fatal("a late database not connected yet taken for a pool")
	}
	c.warm(func() eventlog.DB { return db }, nil, Lookups{}, func() []Window { return []Window{win} })
	time.Sleep(10 * time.Millisecond)
	if calls.Load() != 0 {
		t.Fatalf("warm computed before the database connected: %d", calls.Load())
	}
	ready.Store(true)
	for i := 0; i < 200 && !c.whole(win); i++ {
		time.Sleep(time.Millisecond)
	}
	if !c.whole(win) || !pooled(db) {
		t.Fatalf("warm did not compute once connected: %d computations", calls.Load())
	}
}

// 2026-12-10 17:25 CT: 40 answers 502 in an hour of releases. Each page's request computed its own readout of the same
// windows on an empty cache, all at once, and none ended within its budget. At most computeSlots run at once, and a
// narrow request waits for the whole readout being computed (17:47 CT: limited per cache, 24 answers were still 502).
func TestCacheComputesFewAtOnceAndNarrowWaitsForTheWhole(t *testing.T) {
	now := time.Date(2026, 12, 10, 17, 0, 0, 0, Zone)
	var calls, narrowed, running, most atomic.Int32
	gate := make(chan struct{})
	shared := &Cache{c: newResultCache(func() time.Time { return now })}
	c := cacheFor(Lookups{Cache: shared}, nil)
	if c != cacheFor(Lookups{Cache: shared}, time.Now) || cacheFor(Lookups{}, time.Now) == cacheFor(Lookups{}, time.Now) {
		t.Fatal("readers given one Cache share it; the others have their own")
	}
	c.slots = make(chan struct{}, 1)
	var memos sync.Map
	c.compute = func(ctx context.Context, _ eventlog.DB, _ Prom, _ Lookups, w Window) ([]Reading, bool, error) {
		calls.Add(1)
		memos.Store(memoOf(ctx, w), true)
		if skippedSteps(ctx) != "" {
			narrowed.Add(1)
		}
		if n := running.Add(1); n > most.Load() {
			most.Store(n)
		}
		<-gate
		running.Add(-1)
		return []Reading{{Name: "a", Window: w}}, true, nil
	}
	win := ClosedWindow(now, 7)
	var wg sync.WaitGroup
	ask := func(ctx context.Context, w Window) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if got, err := c.readings(ctx, nil, nil, Lookups{}, w); err != nil || len(got) != 1 {
				t.Errorf("got %v, %v", got, err)
			}
		}()
	}
	ask(context.Background(), win)
	for calls.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	ask(withWanted(context.Background(), map[string]bool{"owner_actions": true}), win)
	ask(withWanted(context.Background(), map[string]bool{"wall_blocks": true}), win)
	ask(context.Background(), ClosedWindow(win.From, 7))
	time.Sleep(20 * time.Millisecond)
	if calls.Load() != 1 {
		t.Fatalf("%d computations began on one slot", calls.Load())
	}
	close(gate)
	wg.Wait()
	kept := 0
	memos.Range(func(any, any) bool { kept++; return true })
	if calls.Load() != 2 || most.Load() != 1 || narrowed.Load() != 0 || kept != 1 {
		t.Fatalf("computed %d times (want 2, the two windows), %d at once (want 1), %d narrow (want 0), %d memos (want 1)",
			calls.Load(), most.Load(), narrowed.Load(), kept)
	}
}

// 2026-12-10 17:45 CT: the ledger connected 2 seconds after the start and the warm looked again 30 seconds later, so
// every page's first request computed on its own.
func TestWarmStartsAsSoonAsTheLedgerConnects(t *testing.T) {
	now := time.Date(2026, 12, 10, 17, 0, 0, 0, Zone)
	var calls, asked atomic.Int32
	c := stubCache(&now, true, &calls, nil)
	c.warm(func() eventlog.DB {
		if asked.Add(1) < 3 {
			return nil
		}
		return poolDB{}
	}, nil, Lookups{}, func() []Window { return []Window{ClosedWindow(now, 1), ClosedWindow(now, 7)} })
	for i := 0; i < 200 && calls.Load() < 2; i++ {
		time.Sleep(10 * time.Millisecond)
	}
	if calls.Load() != 2 {
		t.Fatalf("warmed %d windows within 2 seconds, want 2", calls.Load())
	}
}
