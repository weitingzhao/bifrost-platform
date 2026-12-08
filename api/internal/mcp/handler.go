package mcp

import (
	"encoding/json"
	"net/http"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
)

type Handler struct {
	// Sessions lists which MCP code the sessions that called this platform run (overview's sessions).
	Sessions func() []httpmetrics.MCPSession
	// Started is when this platform began keeping them.
	Started time.Time
}

func NewHandler() *Handler {
	return &Handler{Started: time.Now().UTC()}
}

func (h *Handler) HandleTools(w http.ResponseWriter, _ *http.Request) {
	resp := ToolsResponseNow()
	if strings.HasPrefix(resp.TextSource, MismatchPrefix) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "MCP tool text " + resp.TextSource})
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
