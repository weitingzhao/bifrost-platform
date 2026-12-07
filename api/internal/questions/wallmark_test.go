package questions

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// 2026-12-03: the body cap first named itself questions.body_cap, which
// bus/wallrefusal.Mark ignores (not a wall id), so its refusals would have
// been counted under the bare route. The cap is counted under its own wall.
func TestBodyCapIsCountedUnderItsWall(t *testing.T) {
	c := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(c, func(*http.Request) string { return "tester" }))
	svc := &Service{}
	r.Post("/questions", func(w http.ResponseWriter, r *http.Request) { svc.readBody(w, r) })
	w := httptest.NewRecorder()
	r.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/questions", bytes.NewReader(make([]byte, maxBodyBytes+1))))
	if w.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("status %d", w.Code)
	}
	rows := c.Drain()
	if len(rows) != 1 || rows[0].Wall != "questions.body-cap" {
		t.Fatalf("rows %+v", rows)
	}
}

// 2026-12-06: law_blocks (11-29..12-05) counted one refused withdraw under
// route:POST /api/v1/questions/{id}/withdraw, law unknown: the requester check
// refused without naming its wall. A refused withdraw counts under
// questions.requester-only; a 409 for a question no longer open is not a
// refusal and is not counted.
func TestRequesterOnlyIsCountedUnderItsWall(t *testing.T) {
	s := contractSvc(t, time.Date(2026, 10, 11, 6, 0, 0, 0, time.UTC))
	req := map[string]any{
		"idempotency_key": "0123456789abcdef", "title": "Mine", "body": "b",
		"options": []any{map[string]any{"label": "A"}, map[string]any{"label": "B"}}, "recommended": 1,
		"urgency": "u", "meanwhile": "m", "ttl_hours": 24,
	}
	if res := s.Create(context.Background(), "thread-a", "reporter", "reporter", mustJSON(t, req)); res.Code != http.StatusCreated {
		t.Fatalf("create = %d %v", res.Code, res.Body)
	}
	c := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(c, func(*http.Request) string { return "tester" }))
	reason := mustJSON(t, map[string]any{"reason": "no"})
	r.Post("/questions/{id}/withdraw", func(w http.ResponseWriter, r *http.Request) {
		writeResult(w, s.Withdraw(r.Context(), r.Header.Get("X-Session"), "op", "operator", chi.URLParam(r, "id"), reason))
	})
	call := func(op, session string) int {
		w := httptest.NewRecorder()
		q := httptest.NewRequest(http.MethodPost, "/questions/Q12/"+op, nil)
		q.Header.Set("X-Session", session)
		r.ServeHTTP(w, q)
		return w.Code
	}
	if code := call("withdraw", "thread-b"); code != http.StatusForbidden {
		t.Fatalf("other withdraw = %d", code)
	}
	if code := call("withdraw", "thread-a"); code != http.StatusOK {
		t.Fatalf("own withdraw = %d", code)
	}
	if code := call("withdraw", "thread-a"); code != http.StatusConflict {
		t.Fatalf("closed withdraw = %d", code)
	}
	rows := c.Drain()
	if len(rows) != 1 || rows[0].Wall != "questions.requester-only" || rows[0].Status != http.StatusForbidden {
		t.Fatalf("rows %+v", rows)
	}
}
