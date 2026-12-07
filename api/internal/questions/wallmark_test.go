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
// refused without naming its wall. Withdraw and ack name questions.requester-only;
// a 409 for a question no longer open is not a refusal and names none.
func TestRequesterOnlyIsMarked(t *testing.T) {
	start := time.Date(2026, 10, 11, 6, 0, 0, 0, time.UTC)
	s := contractSvc(t, start)
	req := map[string]any{
		"idempotency_key": "0123456789abcdef", "title": "Mine", "body": "b",
		"options": []any{map[string]any{"label": "A"}, map[string]any{"label": "B"}}, "recommended": 1,
		"urgency": "u", "meanwhile": "m", "ttl_hours": 24,
	}
	if res := s.Create(context.Background(), "thread-a", "reporter", "reporter", mustJSON(t, req)); res.Code != http.StatusCreated {
		t.Fatalf("create = %d %v", res.Code, res.Body)
	}
	reason := mustJSON(t, map[string]any{"reason": "no"})
	for name, call := range map[string]func(context.Context) Result{
		"withdraw": func(ctx context.Context) Result { return s.Withdraw(ctx, "thread-b", "op", "operator", "Q12", reason) },
		"ack": func(ctx context.Context) Result {
			return s.Ack(ctx, "thread-b", "op", "operator", "Q12", mustJSON(t, map[string]any{}))
		},
	} {
		ctx := wallrefusal.With(context.Background())
		res := call(ctx)
		if name == "withdraw" && res.Code != http.StatusForbidden {
			t.Fatalf("%s = %d %v", name, res.Code, res.Body)
		}
		if res.Code == http.StatusForbidden && wallrefusal.Marked(ctx) != "questions.requester-only" {
			t.Fatalf("%s marked %q", name, wallrefusal.Marked(ctx))
		}
	}
	ctx := wallrefusal.With(context.Background())
	if res := s.Withdraw(ctx, "thread-a", "reporter", "reporter", "Q12", reason); res.Code != http.StatusOK {
		t.Fatalf("own withdraw = %d %v", res.Code, res.Body)
	}
	if res := s.Withdraw(ctx, "thread-a", "reporter", "reporter", "Q12", reason); res.Code != http.StatusConflict || wallrefusal.Marked(ctx) != "" {
		t.Fatalf("closed withdraw = %d marked %q", res.Code, wallrefusal.Marked(ctx))
	}
}
