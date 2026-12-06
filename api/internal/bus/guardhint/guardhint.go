// Package guardhint records each hint an agent hook gives on the bus
// (guard.hint.recorded) and counts them by kind. A hint only tells a session
// something (a probe, LAW-17 六); it refuses nothing, so it is not a guard
// block (bus/guardblock), whose counts are the walls' refusals. How often
// each hint fires was otherwise only in session transcripts on one machine,
// which is no system archive (LAW-8). A hint carries its kind and the
// session, never the command: a command can hold paths and names that must
// not leave the machine.
//
//	POST /api/v1/bus/guard-hints   {hint, session, host?, hinted_at?}: one hint
//	                               (201 recorded; 200 already recorded, see Record)
//	GET  /api/v1/bus/guard-hints?days=7   the hints of the window counted by kind, and first_recorded
//
// hint is the hook's own name for the kind (lower case, digits and -); the
// list is open, so a hook adds a kind without a change here. hinted_at is
// when the hook gave it: a reporter may post later, so the event's own time
// is when it was posted, and a count by day needs the hint's.
package guardhint

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Type is the registered event type; Stream the ledger stream of all hints.
const (
	Type   = "guard.hint.recorded"
	Stream = "guard-hints"
	Ref    = "/api/v1/bus/guard-hints"
)

const (
	defaultDays = 7
	maxDays     = 90
)

var (
	hintR    = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,47}$`)
	sessionR = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,80}$`)
	hostR    = regexp.MustCompile(`^[A-Za-z0-9_.-]{1,63}$`)
)

// Hint is one hint as the reporter states it.
type Hint struct {
	Hint     string `json:"hint"`
	Session  string `json:"session"`
	Host     string `json:"host"`
	HintedAt string `json:"hinted_at"`
}

// Body is the event body of a hint, or why it is refused.
func Body(h Hint) (map[string]any, error) {
	kind := strings.TrimSpace(h.Hint)
	if !hintR.MatchString(kind) {
		return nil, fmt.Errorf("hint is the hook's name for the kind: lower case letters, digits and -, at most 48")
	}
	s := strings.TrimSpace(h.Session)
	if s == "" {
		s = "-"
	}
	if s != "-" && !sessionR.MatchString(s) {
		return nil, fmt.Errorf("session is the session id, letters, digits and _.:- only")
	}
	out := map[string]any{"subject": kind, "hint": kind, "session": s, "ref": Ref, "change": "recorded"}
	if host := strings.TrimSpace(h.Host); host != "" {
		if !hostR.MatchString(host) {
			return nil, fmt.Errorf("host is a machine name, letters, digits and _.- only")
		}
		out["host"] = host
	}
	if at := strings.TrimSpace(h.HintedAt); at != "" {
		t, err := time.Parse(time.RFC3339Nano, at)
		if err != nil {
			return nil, fmt.Errorf("hinted_at is an RFC 3339 time")
		}
		out["hinted_at"] = t.UTC().Format(time.RFC3339Nano)
	}
	return out, nil
}

// Record appends one hint as the writer; the event's id is returned, or 0
// with true when the hint was already recorded. A hint that names when it
// was given is the same hint as one already on the stream with the same
// kind, session, hinted_at and host (when it names one), so a reporter that
// posts it again appends nothing; one without hinted_at is always appended.
func Record(ctx context.Context, db eventlog.DB, w actor.Writer, h Hint) (int64, bool, error) {
	body, err := Body(h)
	if err != nil {
		return 0, false, err
	}
	var id int64
	var dup bool
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, w, false); err != nil {
			return err
		}
		if at, ok := body["hinted_at"].(string); ok {
			if err := eventlog.LockStream(ctx, tx, Stream); err != nil {
				return err
			}
			same := map[string]string{"hint": body["hint"].(string), "session": body["session"].(string), "hinted_at": at}
			if host, ok := body["host"].(string); ok {
				same["host"] = host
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

// Kind is one hint kind's count in a window.
type Kind struct {
	Hint     string    `json:"hint"`
	Count    int       `json:"count"`
	Sessions int       `json:"sessions"`
	Last     time.Time `json:"last"`
}

// Counts is GET /bus/guard-hints.
type Counts struct {
	Days  int       `json:"days"`
	Since time.Time `json:"since"`
	Total int       `json:"total"`
	Kinds []Kind    `json:"kinds"`
	// FirstRecorded is when the platform recorded its first hint (null when
	// none): before it a window holds no record, not zero hints.
	FirstRecorded *time.Time `json:"first_recorded"`
	Note          string     `json:"note"`
}

// FirstRecorded is when the first hint was recorded; nil when none was.
func FirstRecorded(ctx context.Context, db eventlog.DB) (*time.Time, error) {
	var at *time.Time
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		r, ok, err := eventlog.First(ctx, tx, Stream)
		if ok {
			t := r.At.UTC()
			at = &t
		}
		return err
	})
	return at, err
}

// Count reads the hints given since the time, counted by kind; a hint is
// placed in time by hinted_at when it names one, else by when it was posted.
// A hint is posted no earlier than it is given, so the events posted since
// the time hold every hint given since then.
func Count(ctx context.Context, db eventlog.DB, since time.Time) ([]Kind, error) {
	var rows []eventlog.Row
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		rows, err = eventlog.OfType(ctx, tx, Type, since, time.Now().Add(time.Hour))
		return err
	})
	if err != nil {
		return nil, err
	}
	by := map[string]*Kind{}
	sessions := map[string]map[string]bool{}
	for _, r := range rows {
		if r.Stream != Stream {
			continue
		}
		hint, _ := r.Body["hint"].(string)
		if hint == "" {
			continue
		}
		at := r.At
		if s, ok := r.Body["hinted_at"].(string); ok {
			if t, err := time.Parse(time.RFC3339Nano, s); err == nil {
				at = t
			}
		}
		if at.Before(since) {
			continue
		}
		k := by[hint]
		if k == nil {
			k = &Kind{Hint: hint}
			by[hint] = k
			sessions[hint] = map[string]bool{}
		}
		k.Count++
		if s, _ := r.Body["session"].(string); s != "" {
			sessions[hint][s] = true
		}
		if at.After(k.Last) {
			k.Last = at.UTC()
		}
	}
	kinds := make([]Kind, 0, len(by))
	for h, k := range by {
		k.Sessions = len(sessions[h])
		kinds = append(kinds, *k)
	}
	sort.Slice(kinds, func(i, j int) bool {
		if kinds[i].Count != kinds[j].Count {
			return kinds[i].Count > kinds[j].Count
		}
		return kinds[i].Hint < kinds[j].Hint
	})
	return kinds, nil
}

// API is the routes' dependencies: the ledger (nil while it is not
// connected), who the request writes as, and the clock.
type API struct {
	DB  func() eventlog.DB
	Who func(*http.Request) (actor.Writer, error)
	Now func() time.Time
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// HandleRecord is POST /bus/guard-hints.
// wall: foundation.guardhint-record law: LAW-10 三 reviewed: 2026-12-05 guards: a hint written by a non-reporter, or an oversized body revoke: when hints are read from the hosts directly basis: irreversible
func (a API) HandleRecord(w http.ResponseWriter, r *http.Request) {
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	var h Hint
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&h); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {hint, session, host?, hinted_at?}: " + err.Error()})
		return
	}
	who, err := a.Who(r)
	if err != nil {
		wallrefusal.Mark(r.Context(), "foundation.guardhint-record")
		writeJSON(w, http.StatusForbidden, map[string]string{"error": err.Error()})
		return
	}
	id, dup, err := Record(r.Context(), db, who, h)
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

// HandleCount is GET /bus/guard-hints?days=N (1–90, default 7).
func (a API) HandleCount(w http.ResponseWriter, r *http.Request) {
	db := a.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the ledger is not connected"})
		return
	}
	days := defaultDays
	if q := r.URL.Query().Get("days"); q != "" {
		n, err := strconv.Atoi(q)
		if err != nil || n < 1 || n > maxDays {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("days is 1 to %d", maxDays)})
			return
		}
		days = n
	}
	now := time.Now
	if a.Now != nil {
		now = a.Now
	}
	since := now().UTC().AddDate(0, 0, -days)
	kinds, err := Count(r.Context(), db, since)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	first, err := FirstRecorded(r.Context(), db)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	total := 0
	for _, k := range kinds {
		total += k.Count
	}
	writeJSON(w, http.StatusOK, Counts{Days: days, Since: since, Total: total, Kinds: kinds, FirstRecorded: first,
		Note: "a hint is counted on the day the hook gave it (hinted_at), else the day it was posted; a kind no hook reported is absent, not zero"})
}
