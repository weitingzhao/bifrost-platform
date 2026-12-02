package observe

import (
	"context"
	"net/http"
	"testing"
	"time"
)

// Origin: 2026-12-02, GET /bus/observe took 1.0 to 1.8 s on PROD. A first
// cache kept an answer one minute, but real pages read about every four
// minutes, so nearly every real read missed it (server mean 1.2 s after the
// release). Within the TTL the answer is served; past it and within MaxStale
// the old answer is served at once while a refresh replaces it; past
// MaxStale it is computed for the request. A failure is never kept (its
// control), and windows are kept apart.
func TestCacheServesStaleWhileItRefreshes(t *testing.T) {
	c := NewCache(time.Minute, 10*time.Minute)
	var later []func()
	c.async = func(f func()) { later = append(later, f) }
	ctx := context.Background()
	t0 := time.Now().Add(-time.Hour)
	n := 0
	ok := func(context.Context, time.Time) (int, any) { n++; return http.StatusOK, map[string]int{"n": n} }

	if _, b := c.get(ctx, 24, t0, ok); string(b) != `{"n":1}` {
		t.Fatalf("first %s", b)
	}
	if _, b := c.get(ctx, 24, t0.Add(59*time.Second), ok); string(b) != `{"n":1}` || n != 1 {
		t.Fatalf("inside the TTL computed again: %s n=%d", b, n)
	}
	// Past the TTL: the old answer at once, one refresh queued however many reads come.
	for i := 0; i < 3; i++ {
		if _, b := c.get(ctx, 24, t0.Add(4*time.Minute), ok); string(b) != `{"n":1}` {
			t.Fatalf("a stale read did not answer from memory: %s", b)
		}
	}
	if len(later) != 1 || n != 1 {
		t.Fatalf("refreshes queued %d, computed %d; want 1 queued, none yet", len(later), n)
	}
	later[0]()
	if _, b := c.get(ctx, 24, time.Now(), ok); string(b) != `{"n":2}` {
		t.Fatalf("after the refresh: %s", b)
	}
	// Past MaxStale: computed for the request.
	c.by[1] = cachedPicture{at: time.Now().Add(-11 * time.Minute), body: []byte(`{"old":true}`)}
	if _, b := c.get(ctx, 1, time.Now(), ok); string(b) != `{"n":3}` {
		t.Fatalf("an answer past MaxStale was served: %s", b)
	}
	fail := func(context.Context, time.Time) (int, any) {
		return http.StatusServiceUnavailable, map[string]string{"error": "down"}
	}
	if code, _ := c.get(ctx, 2, time.Now(), fail); code != http.StatusServiceUnavailable {
		t.Fatalf("code %d", code)
	}
	if _, kept := c.by[2]; kept {
		t.Fatal("a failure was kept")
	}
}
