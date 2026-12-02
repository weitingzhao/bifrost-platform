package observe

import (
	"net/http"
	"testing"
	"time"
)

// Origin: 2026-12-02, GET /bus/observe took 1.0 to 1.8 s on PROD and was
// computed for every open Bus and Signals page. A window's answer is kept for
// the TTL and computed again after it; a failure is not kept (its control),
// and another window is computed on its own.
func TestCacheKeepsAWindowsAnswerForItsTTL(t *testing.T) {
	c := NewCache(time.Minute)
	t0 := time.Date(2026, 12, 2, 9, 0, 0, 0, time.UTC)
	n := 0
	ok := func(time.Time) (int, any) { n++; return http.StatusOK, map[string]int{"n": n} }
	if _, b := c.get(24, t0, ok); string(b) != `{"n":1}` {
		t.Fatalf("first %s", b)
	}
	if _, b := c.get(24, t0.Add(59*time.Second), ok); string(b) != `{"n":1}` || n != 1 {
		t.Fatalf("inside the TTL computed again: %s n=%d", b, n)
	}
	if _, b := c.get(24, t0.Add(61*time.Second), ok); string(b) != `{"n":2}` {
		t.Fatalf("past the TTL kept the old answer: %s", b)
	}
	if _, b := c.get(1, t0.Add(61*time.Second), ok); string(b) != `{"n":3}` {
		t.Fatalf("another window shared the answer: %s", b)
	}
	fail := func(time.Time) (int, any) {
		n++
		return http.StatusServiceUnavailable, map[string]string{"error": "down"}
	}
	if code, _ := c.get(2, t0, fail); code != http.StatusServiceUnavailable {
		t.Fatalf("code %d", code)
	}
	if code, _ := c.get(2, t0.Add(time.Second), ok); code != http.StatusOK {
		t.Fatalf("a failure was kept: %d", code)
	}
}
