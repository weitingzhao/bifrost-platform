package catalog

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Origin: 2026-12-04, the Console's Crew page waited 26.9 s on
// GET /catalog/workforce: past the one-minute answer the request rebuilt it
// while holding the cache, and each seat's doing read the whole ledger one
// seat after another. An answer past its minute is served at once while one
// rebuild runs behind it; only the first answer ever is waited for.
// Control: the first request does wait for the first build.
func TestWorkforceServesTheOldAnswerWhileItRebuilds(t *testing.T) {
	var mu sync.Mutex
	now := time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC)
	clock := func() time.Time { mu.Lock(); defer mu.Unlock(); return now }
	s := &Scanner{Kept: memKept{}, Now: clock}
	var builds atomic.Int32
	release := make(chan struct{}, 4)
	in := WorkforceInputs{Edges: func(context.Context) (json.RawMessage, time.Time, error) {
		if builds.Add(1) > 1 {
			<-release
		}
		return nil, time.Time{}, nil
	}}
	rt := NewWorkforceRoute(s, in)
	get := func() Workforce {
		w := httptest.NewRecorder()
		rt.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/workforce", nil))
		var got Workforce
		if err := json.Unmarshal(w.Body.Bytes(), &got); err != nil {
			t.Fatalf("%d %s", w.Code, w.Body.String())
		}
		return got
	}
	first := get()
	if builds.Load() != 1 || !first.ReadAt.Equal(now) {
		t.Fatalf("control: the first request waits for the first build: builds=%d read_at=%v", builds.Load(), first.ReadAt)
	}
	mu.Lock()
	now = now.Add(2 * time.Minute)
	mu.Unlock()
	done := make(chan Workforce, 3)
	for i := 0; i < 3; i++ {
		go func() { done <- get() }()
	}
	for i := 0; i < 3; i++ {
		select {
		case got := <-done:
			if !got.ReadAt.Equal(first.ReadAt) {
				t.Errorf("a stale request is answered with the old read, got read_at %v", got.ReadAt)
			}
		case <-time.After(5 * time.Second):
			t.Fatal("a stale request waited for the rebuild")
		}
	}
	release <- struct{}{}
	deadline := time.Now().Add(5 * time.Second)
	for {
		if got := get(); got.ReadAt.After(first.ReadAt) {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the rebuild never replaced the old read")
		}
		time.Sleep(10 * time.Millisecond)
	}
	if n := builds.Load(); n != 2 {
		t.Errorf("three stale requests start one rebuild, builds=%d", n)
	}
}

// Origin: 2026-12-04, same incident: the seats' doing was read one seat at a
// time. The seats are read side by side, at most doingAt at once, and a seat
// whose read fails has none.
func TestDoingAllReadsSeatsSideBySide(t *testing.T) {
	seats := []Seat{{Seat: "a"}, {Seat: "b"}, {Seat: "c"}, {Seat: "d"}, {Seat: "gone", Ended: "2026-12-01"}, {Seat: "e"}}
	var cur, peak atomic.Int32
	gate := make(chan struct{})
	go func() { time.Sleep(50 * time.Millisecond); close(gate) }()
	got := doingAll(context.Background(), func(_ context.Context, seat string) (*Doing, error) {
		if seat == "gone" {
			t.Errorf("an ended seat is not read")
		}
		n := cur.Add(1)
		for {
			p := peak.Load()
			if n <= p || peak.CompareAndSwap(p, n) {
				break
			}
		}
		<-gate
		cur.Add(-1)
		if seat == "e" {
			return nil, context.DeadlineExceeded
		}
		return &Doing{ID: seat}, nil
	}, seats)
	if p := peak.Load(); p < 2 || p > doingAt {
		t.Errorf("peak concurrency %d, want 2..%d", p, doingAt)
	}
	if len(got) != 4 || got["a"].ID != "a" || got["e"] != nil {
		t.Errorf("doing %+v", got)
	}
}
