// Package capmiss records a find_capability search that found nothing: the
// words an agent typed, which harness and session asked. Station's
// capability directory (agent-config/CAPABILITIES.md) is what was searched,
// so a miss is station's to read and to answer by adding the row that was
// missing; the #brief services-gaps block counts them.
package capmiss

import (
	"context"
	"net/http"
	"strings"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Type is the event type of a miss, registered under station in
// bus/registry/ledger/types.yaml.
const Type = "capability_missed"

// Stream is the one stream every miss is appended to.
const Stream = "capability-missed"

// maxQuery is how many characters of the query are kept.
const maxQuery = 200

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{Type},
		Bodies: map[string][]eventlog.Field{Type: {
			{Name: "query", Kind: eventlog.Str},
			{Name: "harness", Kind: eventlog.Str, Optional: true},
			{Name: "session", Kind: eventlog.Str, Optional: true},
			{Name: "truncated", Kind: eventlog.Bool, Optional: true},
		}},
	})
}

// Miss is one search that found nothing.
type Miss struct {
	Query   string `json:"query"`
	Harness string `json:"harness,omitempty"`
	Session string `json:"session,omitempty"`
}

// body checks m and gives the event body; the query is kept to its first
// maxQuery characters.
func body(m Miss) (map[string]any, error) {
	q := strings.TrimSpace(m.Query)
	if q == "" {
		return nil, eventlog.Invalid("query is empty")
	}
	b := map[string]any{}
	if utf8.RuneCountInString(q) > maxQuery {
		q = string([]rune(q)[:maxQuery])
		b["truncated"] = true
	}
	b["query"] = q
	if h := strings.TrimSpace(m.Harness); h != "" {
		if len(h) > 32 {
			return nil, eventlog.Invalid("harness is at most 32 characters")
		}
		b["harness"] = h
	}
	if s := strings.TrimSpace(m.Session); s != "" {
		if len(s) > 128 {
			return nil, eventlog.Invalid("session is at most 128 characters")
		}
		b["session"] = s
	}
	return b, nil
}

// Record appends one miss as actor.
func Record(ctx context.Context, db eventlog.DB, actor string, m Miss) error {
	b, err := body(m)
	if err != nil {
		return err
	}
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream, Type: Type, Actor: actor, Body: b})
		return err
	})
}

// Host is what the agent runtime's HTTP layer lends these routes.
type Host interface {
	DB() eventlog.DB
	Writer(*http.Request) (actor.Writer, error)
	Decode(w http.ResponseWriter, r *http.Request, v any) bool
	JSON(w http.ResponseWriter, status int, v any)
	Fail(w http.ResponseWriter, err error)
}

// Routes are station's handlers.
type Routes struct{ Host Host }

// HandlePost is POST /capability-misses {query, harness?, session?}: the
// platform MCP server posts it when find_capability matched no tool and no
// directory row. Recorded as the writer. Answers {recorded: 1}.
func (rt Routes) HandlePost(w http.ResponseWriter, r *http.Request) {
	var m Miss
	if !rt.Host.Decode(w, r, &m) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if err := Record(r.Context(), rt.Host.DB(), who.Actor, m); err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"recorded": 1})
}
