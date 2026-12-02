package evalreadings

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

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
	_, _ = c.readings(context.Background(), nil, nil, Lookups{}, win)
	if calls.Load() != 3 {
		t.Fatalf("after cacheFull computed %d times in all, want 3", calls.Load())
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
