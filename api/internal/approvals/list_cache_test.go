package approvals

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
)

// 事故 2026-12-03: PROD platform-api was OOM-killed five times while one
// caller asked GET /approvals?status=all a dozen times a second; each answer
// read the whole document and an assessment stream per card again. Requests
// with the same query now share one build, and a write ends the sharing.
func TestSameListQueryIsBuiltOnceUntilAWrite(t *testing.T) {
	s, _ := lifetimeService(t)
	for _, subject := range []string{"one", "two", "three"} {
		if res := s.create(context.Background(), "cache", "ib_maintenance", subject, "", nil); res.Status != http.StatusCreated {
			t.Fatalf("create %s: %d %v", subject, res.Status, res.Body)
		}
	}
	var reads atomic.Int32
	s.Assessment = func(context.Context, string) map[string]any {
		reads.Add(1)
		return map[string]any{"ok": true}
	}
	list := func(q string) []map[string]any {
		w := httptest.NewRecorder()
		s.HandleList(w, httptest.NewRequest(http.MethodGet, "/api/v1/approvals?"+q, nil))
		if w.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", q, w.Code, w.Body)
		}
		var body struct {
			Approvals []map[string]any `json:"approvals"`
		}
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil {
			t.Fatal(err)
		}
		return body.Approvals
	}

	var wg sync.WaitGroup
	for range 20 {
		wg.Add(1)
		go func() { defer wg.Done(); list("status=all") }()
	}
	wg.Wait()
	if got := len(list("status=all")); got != 3 {
		t.Fatalf("cards %d, want 3", got)
	}
	if n := reads.Load(); n != 3 {
		t.Fatalf("assessment reads %d, want 3: 21 requests with one query share one build", n)
	}

	if got := len(list("status=all&limit=2")); got != 2 {
		t.Fatalf("limit=2 gave %d cards", got)
	}

	if res := s.create(context.Background(), "cache", "ib_maintenance", "four", "", nil); res.Status != http.StatusCreated {
		t.Fatalf("create four: %d %v", res.Status, res.Body)
	}
	if got := len(list("status=all")); got != 4 {
		t.Fatalf("after a write: %d cards, want 4 at once", got)
	}
}

// Same origin as above: limit is new, and a bad one is refused rather than
// read as no limit.
func TestListRefusesABadLimit(t *testing.T) {
	s, _ := lifetimeService(t)
	for _, q := range []string{"limit=0", "limit=-1", "limit=x"} {
		w := httptest.NewRecorder()
		s.HandleList(w, httptest.NewRequest(http.MethodGet, "/api/v1/approvals?status=all&"+q, nil))
		if w.Code != http.StatusBadRequest {
			t.Fatalf("%s: %d, want 400", q, w.Code)
		}
	}
}
