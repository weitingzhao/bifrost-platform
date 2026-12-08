// Package acceptance records each reading of the decoupling acceptance on
// the bus (foundation.acceptance.measured). By 决定 2026-11-21 Foundation's
// state goes on the coordination bus, whoever consumes it: a seat's notes and
// a script's output are no system archive (LAW-8). The reading carries the
// ruler's version, because the ruler is Foundation's own script and changes;
// a score without its version is not comparable.
//
//	POST /api/v1/bus/acceptance   {ruler, score, passed, items, platform_commit, read_at}: one reading
//	GET  /api/v1/bus/acceptance   the newest reading, however old (GET /bus/events looks back 24 hours only)
package acceptance

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"strings"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Type is the registered event type; Stream the ledger stream of all readings.
const (
	Type   = "foundation.acceptance.measured"
	Stream = "foundation-acceptance"
	Ref    = "/api/v1/bus/events?type=foundation.acceptance.measured"
)

var (
	sha40   = regexp.MustCompile(`^[0-9a-f]{40}$`)
	score   = regexp.MustCompile(`^(10|[0-9])/10$`)
	statusR = regexp.MustCompile(`^(pass|fail|unmeasured)$`)
)

// Reading is one run of the acceptance script as its producer states it.
// Items is the status of items 1 to 10, in order.
type Reading struct {
	Ruler          int      `json:"ruler"`
	Score          string   `json:"score"`
	Items          []string `json:"items"`
	PlatformCommit string   `json:"platform_commit"`
	ReadAt         string   `json:"read_at"`
}

// Body is the event body of a reading, or why it is refused.
func Body(rd Reading) (map[string]any, error) {
	if rd.Ruler < 1 || rd.Ruler > 99 {
		return nil, fmt.Errorf("ruler is the acceptance script's version, 1 to 99")
	}
	if !score.MatchString(rd.Score) {
		return nil, fmt.Errorf("score is n/10")
	}
	if len(rd.Items) != 10 {
		return nil, fmt.Errorf("items is the status of the ten items, in order")
	}
	passed := 0
	for i, s := range rd.Items {
		if !statusR.MatchString(s) {
			return nil, fmt.Errorf("item %d: status is pass, fail or unmeasured", i+1)
		}
		if s == "pass" {
			passed++
		}
	}
	if want := fmt.Sprintf("%d/10", passed); want != rd.Score {
		return nil, fmt.Errorf("score %s does not match the items (%s)", rd.Score, want)
	}
	if !sha40.MatchString(rd.PlatformCommit) {
		return nil, fmt.Errorf("platform_commit is a 40-character sha")
	}
	return map[string]any{
		"subject":         fmt.Sprintf("ruler-%d@%s", rd.Ruler, rd.PlatformCommit),
		"ruler":           rd.Ruler,
		"score":           rd.Score,
		"items":           strings.Join(rd.Items, ","),
		"platform_commit": rd.PlatformCommit,
		"read_at":         strings.TrimSpace(rd.ReadAt),
		"ref":             Ref,
		"change":          "measured",
	}, nil
}

// Record appends one reading as the writer; the event's id is returned.
func Record(ctx context.Context, db eventlog.DB, w actor.Writer, rd Reading) (int64, error) {
	body, err := Body(rd)
	if err != nil {
		return 0, err
	}
	var id int64
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		a, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream, Type: Type, Actor: w.Actor, Body: body})
		id = a.EventID
		return err
	})
	return id, err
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

// HandleRecord is POST /bus/acceptance.
// wall: foundation.acceptance-record law: LAW-10 三 reviewed: 2026-12-02 guards: an acceptance written for another seat, or an oversized body revoke: when acceptances are written by the platform only basis: irreversible
func (a API) HandleRecord(w http.ResponseWriter, r *http.Request) {
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	var rd Reading
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&rd); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {ruler, score, items, platform_commit, read_at}: " + err.Error()})
		return
	}
	who, err := a.Who(r)
	if err != nil {
		wallrefusal.Mark(r.Context(), "foundation.acceptance-record")
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	id, err := Record(r.Context(), db, who, rd)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusCreated, map[string]any{"event": id, "type": Type, "by": who.Actor})
}

// Latest is the newest reading on the stream; false when none was recorded.
func Latest(ctx context.Context, db eventlog.DB) (eventlog.Row, bool, error) {
	var (
		row eventlog.Row
		ok  bool
	)
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		row, ok, err = eventlog.Last(ctx, tx, Stream)
		return err
	})
	return row, ok, err
}

// latestAnswer is GET /bus/acceptance's body: the reading's own fields with
// when and by whom it was recorded, or reading null before the first one.
// The ruler travels with the score: scores of two rulers do not compare.
func latestAnswer(row eventlog.Row, ok bool) map[string]any {
	if !ok {
		return map[string]any{"type": Type, "reading": nil}
	}
	reading := map[string]any{"event": row.ID, "recorded_at": row.At.UTC(), "by": row.Actor}
	for _, k := range []string{"ruler", "score", "items", "platform_commit", "read_at", "subject"} {
		if v, has := row.Body[k]; has {
			reading[k] = v
		}
	}
	return map[string]any{"type": Type, "reading": reading}
}

// HandleLatest is GET /bus/acceptance: the newest reading, for the pages that
// show the score (the foundation conclusion block) whatever its age.
func (a API) HandleLatest(w http.ResponseWriter, r *http.Request) {
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	row, ok, err := Latest(r.Context(), db)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, latestAnswer(row, ok))
}
