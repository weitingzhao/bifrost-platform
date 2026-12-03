// Package guardblock records each refusal by the agent guard on the bus
// (guard.block.recorded). The guard (preflight.js, run on the Owner's
// machines before every tool call) refuses actions; how often each rule
// refuses whom is otherwise only in session transcripts on one machine,
// which is no system archive (LAW-8), and the list of walls under review
// needs it. A block carries the rule and the session, never the command:
// a command can hold paths and names that must not leave the machine.
//
//	POST /api/v1/bus/guard-blocks   {rule, session, host?, blocked_at?, wall?, category?}: one refusal
//	                                 (201 recorded; 200 already recorded, see Record)
//
// blocked_at is when the guard refused (the block log's first column): a
// reporter replays the log later, so the event's own time is when it was
// posted, and a reading by day needs the refusal's. wall is the wall id the
// guard declares for the rule (preflight.<id>); category is what kind of call
// was refused (shell:git-push, Edit, an MCP tool's name), words only, never the
// command.
package guardblock

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Type is the registered event type; Stream the ledger stream of all blocks.
const (
	Type   = "guard.block.recorded"
	Stream = "guard-blocks"
	Ref    = "/api/v1/bus/events?type=guard.block.recorded"
)

// Rules are the kinds preflight.js refuses with (its denyMessage kinds).
var Rules = []string{"D10", "nas", "owner", "approval", "dev-services", "shared-worktree", "push-main", "gitea-primary"}

var (
	sessionR  = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
	hostR     = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,63}$`)
	wallR     = regexp.MustCompile(`^preflight\.[a-z0-9][a-z0-9.-]{0,47}$`)
	categoryR = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
)

// Block is one refusal as the reporter states it.
type Block struct {
	Rule      string `json:"rule"`
	Session   string `json:"session"`
	Host      string `json:"host"`
	BlockedAt string `json:"blocked_at"`
	Wall      string `json:"wall"`
	Category  string `json:"category"`
}

// Body is the event body of a block, or why it is refused.
func Body(b Block) (map[string]any, error) {
	rule := strings.TrimSpace(b.Rule)
	known := false
	for _, r := range Rules {
		known = known || r == rule
	}
	if !known {
		return nil, fmt.Errorf("rule is one of %s", strings.Join(Rules, ", "))
	}
	s := strings.TrimSpace(b.Session)
	if s == "" {
		s = "-"
	}
	if s != "-" && !sessionR.MatchString(s) {
		return nil, fmt.Errorf("session is the session id, letters, digits and _.:- only")
	}
	out := map[string]any{"subject": rule, "rule": rule, "session": s, "ref": Ref, "change": "recorded"}
	if h := strings.TrimSpace(b.Host); h != "" {
		if !hostR.MatchString(h) {
			return nil, fmt.Errorf("host is a machine name, letters, digits and _.- only")
		}
		out["host"] = h
	}
	if at := strings.TrimSpace(b.BlockedAt); at != "" {
		t, err := time.Parse(time.RFC3339Nano, at)
		if err != nil {
			return nil, fmt.Errorf("blocked_at is an RFC 3339 time")
		}
		out["blocked_at"] = t.UTC().Format(time.RFC3339Nano)
	}
	if wl := strings.TrimSpace(b.Wall); wl != "" && wl != "-" {
		if !wallR.MatchString(wl) {
			return nil, fmt.Errorf("wall is the guard's wall id, preflight.<id>")
		}
		out["wall"] = wl
	}
	if c := strings.TrimSpace(b.Category); c != "" && c != "-" {
		if !categoryR.MatchString(c) {
			return nil, fmt.Errorf("category is a word like shell:git-push or a tool name, letters, digits and _.:- only")
		}
		out["category"] = c
	}
	return out, nil
}

// Record appends one block as the writer; the event's id is returned, or 0
// with true when the block was already recorded. A block that names when it
// was refused is the same block as one already on the stream with the same
// rule, session, blocked_at and host (when it names one): a reporter that
// posts it again (its reply lost, or two reporters on one machine replaying
// one log) appends nothing (#804). A block without blocked_at cannot be told
// from another refusal and is always appended.
func Record(ctx context.Context, db eventlog.DB, w actor.Writer, b Block) (int64, bool, error) {
	body, err := Body(b)
	if err != nil {
		return 0, false, err
	}
	var id int64
	var dup bool
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		if at, ok := body["blocked_at"].(string); ok {
			if err := eventlog.LockStream(ctx, tx, Stream); err != nil {
				return err
			}
			same := map[string]string{"rule": body["rule"].(string), "session": body["session"].(string), "blocked_at": at}
			if h, ok := body["host"].(string); ok {
				same["host"] = h
			}
			if dup, err = eventlog.Has(ctx, tx, Stream, Type, same); err != nil || dup {
				return err
			}
		}
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream, Type: Type, Actor: w.Actor, Body: body})
		id = a.EventID
		return err
	})
	return id, dup, err
}

// API is the route's dependencies: the ledger (nil while it is not
// connected) and who the request writes as.
type API struct {
	DB  func() eventlog.DB
	Who func(*http.Request) (actor.Writer, error)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// HandleRecord is POST /bus/guard-blocks.
// wall: foundation.guardblock-record law: LAW-10 三 reviewed: 2026-12-02 guards: a guard block written by a non-reporter, or an oversized body revoke: when guard blocks are read from the hosts directly basis: irreversible
func (a API) HandleRecord(w http.ResponseWriter, r *http.Request) {
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	var b Block
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {rule, session, host?, blocked_at?, wall?, category?}: " + err.Error()})
		return
	}
	who, err := a.Who(r)
	if err != nil {
		wallrefusal.Mark(r.Context(), "foundation.guardblock-record")
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	id, dup, err := Record(r.Context(), db, who, b)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if dup {
		writeJSON(w, http.StatusOK, map[string]any{"type": Type, "already_recorded": true})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"event": id, "type": Type, "by": who.Actor})
}
