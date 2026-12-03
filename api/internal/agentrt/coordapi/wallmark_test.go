package coordapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// refusingHost answers only what the two walls read before they refuse.
type refusingHost struct{ actor string }

func (h refusingHost) DB() eventlog.DB          { return nil }
func (h refusingHost) ClaimPoll() time.Duration { return 0 }
func (h refusingHost) MailWake() func(string) (<-chan struct{}, func()) {
	return nil
}
func (h refusingHost) Writer(*http.Request) (actor.Writer, error) {
	return actor.Writer{Actor: h.actor}, nil
}
func (h refusingHost) ActorOf(r *http.Request) (actor.Writer, error) { return h.Writer(r) }
func (h refusingHost) Decode(http.ResponseWriter, *http.Request, any) bool {
	return false
}
func (h refusingHost) Document(http.ResponseWriter, *http.Request, string, ...any) {}
func (h refusingHost) JSON(w http.ResponseWriter, status int, _ any)               { w.WriteHeader(status) }
func (h refusingHost) Error(w http.ResponseWriter, status int, _, _ string)        { w.WriteHeader(status) }
func (h refusingHost) Fail(w http.ResponseWriter, _ error) {
	w.WriteHeader(http.StatusInternalServerError)
}

// 2026-12-03: LAW-17 四 v8 gives a wall with no record of what it stopped 14
// days to record it; each of the two letter walls names itself on its 403 so
// wall.request.refused counts it by wall, not by route.
func TestTheLetterWallsNameThemselvesWhenTheyRefuse(t *testing.T) {
	rt := Routes{Host: refusingHost{actor: "thread:s1"}}
	c := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, req *http.Request) {
			next.ServeHTTP(w, req.WithContext(actuation.WithPrincipal(req.Context(), actuation.Principal{Name: "operator", Role: actuation.RoleOperator})))
		})
	})
	r.Use(wallrefusal.Middleware(c, func(*http.Request) string { return "thread:s1" }))
	r.Get("/letters", rt.HandleLetters)
	r.Get("/thread", rt.HandleThreadMessages)
	for _, path := range []string{"/letters", "/thread"} {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s: %d, want 403", path, rec.Code)
		}
	}
	got := map[string]string{}
	for _, row := range c.Drain() {
		got[row.Route] = row.Wall
	}
	want := map[string]string{"GET /letters": "coord.letters-read", "GET /thread": "coord.thread-read"}
	for route, wall := range want {
		if got[route] != wall {
			t.Errorf("%s counted under %q, want %q (all: %v)", route, got[route], wall, got)
		}
	}
}
