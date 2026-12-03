package wallrefusal_test

import (
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// 2026-12-03: gates kept no record of what they turned away (LAW-17 四 asks a
// gate's ninety-day record). A refused request is counted under the wall its
// gate marked, an unmarked one under its route, and an answered one, a 400 or
// a request no route matches not at all.
func TestMiddlewareCountsEachRefusalUnderItsWall(t *testing.T) {
	var auth *actuation.AuthService // no principals: every gated request is refused
	counter := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(counter, func(*http.Request) string { return "anonymous" }))
	r.With(auth.Require(actuation.RoleOperator)).Post("/api/v1/guarded/{id}", func(http.ResponseWriter, *http.Request) {})
	r.Get("/api/v1/plain", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusTooManyRequests) })
	r.Get("/api/v1/open", func(http.ResponseWriter, *http.Request) {})
	r.Get("/api/v1/bad", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadRequest) })

	for _, req := range []*http.Request{
		httptest.NewRequest(http.MethodPost, "/api/v1/guarded/a", nil),
		httptest.NewRequest(http.MethodPost, "/api/v1/guarded/b", nil),
		httptest.NewRequest(http.MethodGet, "/api/v1/plain", nil),
		httptest.NewRequest(http.MethodGet, "/api/v1/open", nil),
		httptest.NewRequest(http.MethodGet, "/api/v1/bad", nil),
		httptest.NewRequest(http.MethodGet, "/api/v1/nowhere", nil),
	} {
		r.ServeHTTP(httptest.NewRecorder(), req)
	}

	rows := counter.Drain()
	if len(rows) != 2 {
		t.Fatalf("rows = %+v, want the guarded route and the plain 429", rows)
	}
	got := map[string]wallrefusal.Row{}
	for _, row := range rows {
		got[row.Wall] = row
	}
	g := got["foundation.role-required"]
	if g.Count != 2 || g.Status != http.StatusUnauthorized || g.Route != "POST /api/v1/guarded/{id}" || g.Actor != "anonymous" {
		t.Fatalf("guarded row = %+v", g)
	}
	p := got["route:GET /api/v1/plain"]
	if p.Count != 1 || p.Status != http.StatusTooManyRequests {
		t.Fatalf("unmarked row = %+v", p)
	}
}

// 2026-12-03: Foundation's other gates were unmarked, so their refusals counted
// under the route and the wall's ninety-day record stayed empty (LAW-17 四).
// The issue reader's gate is the in-package sample; the rest mark the same way.
func TestIssueReaderRefusalCountsUnderItsWall(t *testing.T) {
	var auth *actuation.AuthService
	counter := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(counter, func(*http.Request) string { return "anonymous" }))
	r.With(auth.RequireIssueReader()).Get("/api/v1/issues", func(http.ResponseWriter, *http.Request) {})
	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/api/v1/issues", nil))
	rows := counter.Drain()
	if len(rows) != 1 || rows[0].Wall != "foundation.issue-reader-token" || rows[0].Status != http.StatusUnauthorized {
		t.Fatalf("rows = %+v, want one under foundation.issue-reader-token", rows)
	}
}

// 2026-12-03, LANE-COMMWALL, asked by audit (sha256:7d56a113): every refusal
// on the letter walls was recorded as the token's name (operator), so a
// check, a probe and a thread's real need could not be told apart. A refusal
// carries the thread the request said it came from, apart per thread, and a
// header that names no thread is left out.
func TestARefusalCarriesTheThreadItSaid(t *testing.T) {
	counter := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(counter, func(*http.Request) string { return "operator" }))
	r.Get("/api/v1/walled", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusForbidden) })
	for _, session := range []string{"local_a", "local_a", "local_b", "", "not a session"} {
		req := httptest.NewRequest(http.MethodGet, "/api/v1/walled", nil)
		if session != "" {
			req.Header.Set("X-Bifrost-Session", session)
		}
		r.ServeHTTP(httptest.NewRecorder(), req)
	}
	got := map[string]int{}
	for _, row := range counter.Drain() {
		got[row.Thread] = row.Count
		if err := eventlog.CheckBody(wallrefusal.Type, wallrefusal.Body(row)); err != nil {
			t.Errorf("body of %+v refused: %v", row, err)
		}
		if _, said := wallrefusal.Body(row)["thread_said"]; said != (row.Thread != "") {
			t.Errorf("thread_said present %v for thread %q", said, row.Thread)
		}
	}
	want := map[string]int{"thread:local_a": 2, "thread:local_b": 1, "": 2}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("thread %q counted %d, want %d (all %v)", k, got[k], v, got)
		}
	}
}

// 2026-12-03 (LAW-17 四, the verification walls without a record): gates that
// refuse because of the state they guard (the window's holder, an Argo CD
// application syncing itself, a migrator older than the schema) answer 409,
// which was never counted, and Mark dropped every wall id with an underscore
// (the map allows them). A 409 its gate marked counts under that wall; the
// control, an unmarked 409, is a conflict and counts nowhere.
func TestAMarkedConflictCountsUnderItsWall(t *testing.T) {
	counter := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(counter, func(*http.Request) string { return "anonymous" }))
	r.Post("/api/v1/marked", func(w http.ResponseWriter, req *http.Request) {
		wallrefusal.Mark(req.Context(), "gitops.rollback.auto_synced")
		w.WriteHeader(http.StatusConflict)
	})
	r.Post("/api/v1/unmarked", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusConflict) })
	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/v1/marked", nil))
	r.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodPost, "/api/v1/unmarked", nil))
	rows := counter.Drain()
	if len(rows) != 1 || rows[0].Wall != "gitops.rollback.auto_synced" || rows[0].Status != http.StatusConflict {
		t.Fatalf("rows = %+v, want one 409 under gitops.rollback.auto_synced", rows)
	}
}
