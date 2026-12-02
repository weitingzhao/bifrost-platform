package cicddrift

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	actors "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Type is the record of one pass (bus/registry/rocket.yaml).
const (
	Type   = "cicd.drift.read"
	Stream = "cicd-drift"
	Ref    = "/api/v1/delivery/cicd-drift"
	// actor writes the records; the platform seeds it.
	actor = "controller"
)

// Every is how often a pass runs.
const Every = time.Hour

// Body is a pass as the record's body.
func Body(r Result) map[string]any {
	unread := make([]map[string]any, 0, len(r.Unread))
	kinds := make([]string, 0, len(r.Unread))
	for k := range r.Unread {
		kinds = append(kinds, k)
	}
	sort.Strings(kinds)
	for _, k := range kinds {
		unread = append(unread, map[string]any{"kind": k, "objects": r.Unread[k]})
	}
	return map[string]any{
		"subject":           "cicd",
		"ref":               Ref,
		"key":               "cicd",
		"change":            "read",
		"infra_commit":      r.InfraCommit,
		"read_at":           r.ReadAt.UTC().Format(time.RFC3339),
		"compared":          r.Compared,
		"differ_count":      len(r.Differ),
		"not_live_count":    len(r.NotLive),
		"not_in_file_count": len(r.NotInFile),
		"differ":            jsonValue(orEmpty(r.Differ)),
		"not_live":          jsonValue(orEmpty(r.NotLive)),
		"not_in_file":       jsonValue(orEmpty(r.NotInFile)),
		"unparsed":          jsonValue(orEmpty(r.Unparsed)),
		"unread":            jsonValue(unread),
		"policy":            jsonValue(r.Policy),
		"policy_same":       r.Policy.Read && r.Policy.Same,
	}
}

func orEmpty[T any](s []T) []T {
	if s == nil {
		return []T{}
	}
	return s
}

// jsonValue is v as the decoded JSON the event log stores. canon.Parse keeps
// numbers as json.Number, which the ledger's canonical form takes as
// integers; json.Unmarshal would make them float64, which it refuses.
func jsonValue(v any) any {
	raw, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	out, err := canon.Parse(raw)
	if err != nil {
		return nil
	}
	return out
}

// Record appends one pass. A ledger without the controller (a database the
// platform has not seeded) records nothing and says so.
func Record(ctx context.Context, db eventlog.DB, r Result) (bool, error) {
	if db == nil {
		return false, nil
	}
	recorded := false
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if seeded, err := actors.Exists(ctx, tx, actor); err != nil || !seeded {
			return err
		}
		if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: Stream, Type: Type, Actor: actor, Body: Body(r)}); err != nil {
			return err
		}
		recorded = true
		return nil
	})
	return recorded && err == nil, err
}

// Source is what a pass reads.
type Source struct {
	// MainHead is the commit the infra repository's main is at.
	MainHead func(ctx context.Context) (string, error)
	// Files are the files under Dir at a commit, by path.
	Files func(ctx context.Context, commit string) (map[string][]byte, error)
	// Live are the cluster's objects of the compared kinds, in Namespace.
	Live func(ctx context.Context) ([]Live, error)
	// Namespace is the pipelines namespace Live reads.
	Namespace string
	// Policies are the apply pipeline's policy copy and the platform's.
	Policies func(ctx context.Context) (cicd, platform []byte, err error)
	// DB is the agent runtime's database, nil when it is not connected.
	DB func() eventlog.DB
}

// Pass reads, compares and records once.
func (s Source) Pass(ctx context.Context, now time.Time) (Result, error) {
	commit, err := s.MainHead(ctx)
	if err != nil {
		return Result{}, err
	}
	files, err := s.Files(ctx, commit)
	if err != nil {
		return Result{}, err
	}
	live, err := s.Live(ctx)
	if err != nil {
		return Result{}, err
	}
	res := Compare(files, live, s.Namespace)
	res.InfraCommit, res.ReadAt = commit, now
	res.Policy = ComparePolicy(s.Policies(ctx))
	if _, err := Record(ctx, s.DB(), res); err != nil {
		return res, err
	}
	return res, nil
}

// Run runs a pass at start and then every Every until ctx ends.
func (s Source) Run(ctx context.Context) {
	t := time.NewTicker(Every)
	defer t.Stop()
	for {
		pctx, cancel := context.WithTimeout(ctx, 2*time.Minute)
		res, err := s.Pass(pctx, time.Now())
		cancel()
		if err != nil {
			slog.Warn("cicd drift: pass failed", "error", err)
		} else {
			slog.Info("cicd drift: recorded", "infra", res.InfraCommit, "compared", res.Compared,
				"differ", len(res.Differ), "not_live", len(res.NotLive), "policy_same", res.Policy.Same)
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

// Route is GET /api/v1/delivery/cicd-drift: the newest record's body.
type Route struct {
	DB func() eventlog.DB
}

func (rt Route) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	db := rt.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the agent runtime's database is not connected"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	var row eventlog.Row
	var found bool
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		row, found, err = eventlog.Last(ctx, tx, Stream)
		return err
	})
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if !found {
		writeJSON(w, http.StatusOK, map[string]any{"recorded": false, "every": Every.String()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"recorded": true, "every": Every.String(), "event_id": row.ID, "at": row.At.UTC().Format(time.RFC3339), "record": row.Body})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
