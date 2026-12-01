// Package lawapi is legislation's HTTP: the register of laws
// (GET /agentrt/laws), what the Owner said (POST and GET /agentrt/owner-said)
// and the issues drawn from it (POST and GET /agentrt/owner-issues).
//
// The handlers were planapi's (laws.go, ownersaid.go, ownerissues.go) and are
// the same code; they moved on 2026-11-30 when the laws left the plan
// packages for lawstore, so the plan packages hold the plan only. agentrtapi
// still mounts them at the same paths behind the same abilities, and lends
// them what every /agentrt route shares (Host).
package lawapi

import (
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// Host is what the agent runtime's HTTP layer lends the law routes. Each read
// is live: the platform connects the database after the routes are mounted.
type Host interface {
	// DB is the agent runtime's database.
	DB() eventlog.DB
	// Writer is who a request's write is recorded as.
	Writer(*http.Request) (actor.Writer, error)
	// Decode reads a JSON body into v, refusing unknown fields (400).
	Decode(w http.ResponseWriter, r *http.Request, v any) bool
	// JSON answers v with status.
	JSON(w http.ResponseWriter, status int, v any)
	// Error answers {"error": code, "message": msg} with status.
	Error(w http.ResponseWriter, status int, code, msg string)
	// Fail answers an error of the store with its status.
	Fail(w http.ResponseWriter, err error)
	// Logf logs.
	Logf(format string, args ...any)
}

// Routes are legislation's handlers.
type Routes struct {
	Host Host
	// Plans is the plan's side of a law (the plan tree is the approvals
	// line's), bound by the assembly; unbound, GET /laws answers 503.
	Plans lawstore.LawPlansOf
	// SitsIn says whether a writer (thread:<session>) sits in a domain, as the
	// map last read the roster; known is false while it has not. Bound by the
	// assembly; unbound, the text routes answer 503 (LAW-20 三: only the
	// legislation line writes a text version, only the audit line judges one).
	SitsIn func(actor, domain string) (sits, known bool)
}
