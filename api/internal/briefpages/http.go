package briefpages

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Handlers serve GET and PUT /api/v1/agentrt/brief/pages; the server mounts
// and gates them and hands them the agent runtime's database (nil when it is
// not connected) and who a request reads and writes as.
type Handlers struct {
	DB  func() eventlog.DB
	Who func(*http.Request) (actor.Writer, error)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (h Handlers) open(w http.ResponseWriter, r *http.Request) (eventlog.DB, actor.Writer, bool) {
	db := h.DB()
	if db == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the agent runtime database is not connected"})
		return nil, actor.Writer{}, false
	}
	who, err := h.Who(r)
	if err != nil {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "summaries are kept per user, and this caller is no user: " + err.Error()})
		return nil, actor.Writer{}, false
	}
	return db, who, true
}

// Get answers the caller's map.
func (h Handlers) Get(w http.ResponseWriter, r *http.Request) {
	db, who, ok := h.open(w, r)
	if !ok {
		return
	}
	saved, err := Latest(r.Context(), db, who.Actor)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, saved)
}

// Put records one change of the caller's and answers the map after it.
func (h Handlers) Put(w http.ResponseWriter, r *http.Request) {
	var b struct {
		Page   string           `json:"page"`
		Title  string           `json:"title"`
		Blocks []string         `json:"blocks"`
		Groups map[string]Group `json:"groups"`
		Off    []string         `json:"off"`
		Sort   string           `json:"sort"`
		Reset  bool             `json:"reset"`
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 16384)).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body is {page, title, blocks, groups, off, sort} or {page, reset: true}"})
		return
	}
	page := Page{Title: b.Title, Blocks: b.Blocks, Groups: b.Groups, Off: b.Off, Sort: b.Sort}
	if err := Check(b.Page, page, b.Reset); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	db, who, ok := h.open(w, r)
	if !ok {
		return
	}
	saved, err := Set(r.Context(), db, who, b.Page, page, b.Reset)
	switch {
	case errors.Is(err, ErrNotMigrated):
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
	case err != nil:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
	default:
		writeJSON(w, http.StatusOK, saved)
	}
}
