package questions

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"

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
