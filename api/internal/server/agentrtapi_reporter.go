package server

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"net/http"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
)

// Seats use reporter credentials too, but are existing proposers. Use the
// authenticated token name, as writer does, never a client-supplied session
// or body field. The store still checks that a seat is registered.
func limitedReporter(p actuation.Principal) bool {
	return p.Role == actuation.RoleReporter && !strings.HasPrefix(p.Name, "seat:")
}

// wall: assembly.proposers-only law: LAW-5 四 reviewed: 2026-12-02 guards: a plan proposal from a token that is not a proposer revoke: when proposals move into the plan domain's entry basis: irreversible
func proposersOnly(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if limitedReporter(actuation.PrincipalFromContext(r.Context())) {
			wallrefusal.Mark(r.Context(), "assembly.proposers-only")
			writeError(w, http.StatusForbidden, "forbidden", "a reporter may only register external work and append its own observations")
			return
		}
		next.ServeHTTP(w, r)
	})
}
