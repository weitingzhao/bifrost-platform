package approvalrecords

import (
	"context"
	"encoding/json"
	"net/http"
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	"github.com/weitingzhao/bifrost-platform/api/internal/questions"
)

// Comparison says whether the rows agree with the store (TD-602: reads move
// to the rows only once they do). Each record of the store is compared with
// its newest row by status. A row whose record the store no longer holds is
// one the store pruned by size: counted, not a difference.
type Comparison struct {
	Store      int      `json:"store"`
	Rows       int      `json:"rows"`
	Same       int      `json:"same"`
	Missing    int      `json:"missing"`
	Differ     int      `json:"differ"`
	OnlyInRows int      `json:"only_in_rows"`
	Equal      bool     `json:"equal"`
	MissingIDs []string `json:"missing_ids"`
	DifferIDs  []string `json:"differ_ids"`
}

const listedIDs = 20

// Compare compares the store's records (id to status) with the newest rows.
func Compare(ctx context.Context, db eventlog.DB, k Kind, store map[string]string) (Comparison, error) {
	rows, err := Newest(ctx, db, k)
	if err != nil {
		return Comparison{}, err
	}
	c := Comparison{Store: len(store), Rows: len(rows), MissingIDs: []string{}, DifferIDs: []string{}}
	ids := make([]string, 0, len(store))
	for id := range store {
		ids = append(ids, id)
	}
	sort.Strings(ids)
	for _, id := range ids {
		r, ok := rows[id]
		switch {
		case !ok:
			c.Missing++
			if len(c.MissingIDs) < listedIDs {
				c.MissingIDs = append(c.MissingIDs, id)
			}
		case r.Status != store[id]:
			c.Differ++
			if len(c.DifferIDs) < listedIDs {
				c.DifferIDs = append(c.DifferIDs, id)
			}
		default:
			c.Same++
		}
	}
	for id := range rows {
		if _, ok := store[id]; !ok {
			c.OnlyInRows++
		}
	}
	c.Equal = c.Missing == 0 && c.Differ == 0
	return c, nil
}

// CompareRoute answers GET /readings/record-rows: the comparison of the
// approval cards and of the questions with their rows.
type CompareRoute struct {
	DB func() eventlog.DB
	// Approvals and Questions are each store's records, id to status.
	Approvals func() (map[string]string, error)
	Questions func() (map[string]string, error)
}

// ApprovalStatuses and QuestionStatuses turn a store's records into the
// route's input.
func ApprovalStatuses(read func() ([]approvals.Approval, error)) func() (map[string]string, error) {
	return func() (map[string]string, error) {
		cards, err := read()
		out := map[string]string{}
		for _, a := range cards {
			out[a.ID] = a.Status
		}
		return out, err
	}
}

func QuestionStatuses(read func() ([]questions.Question, error)) func() (map[string]string, error) {
	return func() (map[string]string, error) {
		qs, err := read()
		out := map[string]string{}
		for _, q := range qs {
			out[q.ID] = q.Status
		}
		return out, err
	}
}

func (rt CompareRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	out := map[string]any{"as_of": time.Now().UTC()}
	var db eventlog.DB
	if rt.DB != nil {
		db = rt.DB()
	}
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the agent runtime's database is not connected"})
		return
	}
	if rt.Approvals != nil {
		store, err := rt.Approvals()
		if err == nil {
			c, cerr := Compare(r.Context(), db, Approvals, store)
			err = cerr
			out["approvals"] = c
		}
		if err != nil {
			out["approvals_error"] = err.Error()
		}
	}
	if rt.Questions != nil {
		store, err := rt.Questions()
		if err == nil {
			c, cerr := Compare(r.Context(), db, Questions, store)
			err = cerr
			out["questions"] = c
		}
		if err != nil {
			out["questions_error"] = err.Error()
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
