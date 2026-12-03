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

// 2026-12-03: the UI engine's GET approvals?status=all answered 828 KB each
// time, mostly the cards' commands and executor results. ?view=summary leaves
// those out and keeps what a list row shows; without it the answer is whole.
func TestListSummaryViewDropsTheFullText(t *testing.T) {
	s, _ := lifetimeService(t)
	if res := s.create(context.Background(), "cache", "ib_maintenance", "one", "", nil); res.Status != http.StatusCreated {
		t.Fatalf("create: %d %v", res.Status, res.Body)
	}
	get := func(q string) (int, []map[string]any) {
		w := httptest.NewRecorder()
		s.HandleList(w, httptest.NewRequest(http.MethodGet, "/api/v1/approvals?"+q, nil))
		var body struct {
			Approvals []map[string]any `json:"approvals"`
		}
		_ = json.Unmarshal(w.Body.Bytes(), &body)
		return w.Code, body.Approvals
	}
	_, full := get("status=all")
	_, sum := get("status=all&view=summary")
	if len(full) != 1 || len(sum) != 1 {
		t.Fatalf("full %d cards, summary %d", len(full), len(sum))
	}
	if _, ok := full[0]["params"]; !ok {
		t.Fatalf("full card has no params: %v", full[0])
	}
	for _, k := range heavyFields {
		if _, ok := sum[0][k]; ok {
			// The card never ran, so execution has nothing to keep either.
			t.Fatalf("summary keeps %s", k)
		}
	}
	for _, k := range []string{"id", "number", "status", "summary", "action"} {
		if sum[0][k] != full[0][k] {
			t.Fatalf("summary lost %s: %v", k, sum[0])
		}
	}
	if code, _ := get("status=all&view=full"); code != http.StatusBadRequest {
		t.Fatalf("view=full answered %d, want 400", code)
	}
}

// 2026-12-03: the Console overview still read the whole list because the
// summary dropped execution, where it reads the finish time and exit code.
func TestListSummaryKeepsTheExecutionOutcome(t *testing.T) {
	body := map[string]any{"approvals": []any{
		map[string]any{"id": "a", "execution": map[string]any{
			"finished_at": "2026-12-03T21:00:00Z", "exit_code": 2, "output_tail": "boom", "lease_id": "l"}},
		map[string]any{"id": "b", "execution": map[string]any{"attempts": 0, "deadline": "2026-12-03T21:00:00Z"}},
		map[string]any{"id": "c"},
	}}
	got := summarized(body).(map[string]any)["approvals"].([]map[string]any)
	ex, ok := got[0]["execution"].(map[string]any)
	if !ok || len(ex) != 2 || ex["finished_at"] != "2026-12-03T21:00:00Z" || ex["exit_code"] != float64(2) {
		t.Fatalf("ran card's execution = %v, want only finished_at and exit_code", got[0]["execution"])
	}
	for _, i := range []int{1, 2} {
		if _, ok := got[i]["execution"]; ok {
			t.Fatalf("card %s keeps execution: %v", got[i]["id"], got[i])
		}
	}
}
