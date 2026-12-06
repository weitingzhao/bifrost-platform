package mcp

import (
	"encoding/json"
	"net/http"
	"os"
	"path/filepath"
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

func (h *Handler) HandleStatus(w http.ResponseWriter, _ *http.Request) {
	// Counts only: the structure, not the text.
	tools := structureTools()
	impl := len(tools)
	apiURL := os.Getenv("PLATFORM_API_URL")
	if apiURL == "" {
		apiURL = "http://127.0.0.1:8780"
	}
	scriptPath := resolveMcpScriptPath()
	writeJSON(w, http.StatusOK, StatusResponse{
		ServerName:       ServerName,
		ServerVersion:    ServerVersion,
		Transport:        "stdio",
		PlatformAPIURL:   apiURL,
		ScriptPath:       scriptPath,
		CursorConfig:     cursorConfigHints(scriptPath, apiURL),
		ToolCount:        len(tools),
		ImplementedCount: impl,
		GeneratedAt:      time.Now().UTC(),
	})
}

func cursorConfigHints(scriptPath, apiURL string) CursorConfigHints {
	return CursorConfigHints{
		Command: "npx",
		Args:    []string{"tsx", scriptPath},
		// No token: against a loopback API the MCP client reads bifrost-platform/.env.
		Env: []string{
			"PLATFORM_API_URL=" + apiURL,
		},
	}
}

func resolveMcpScriptPath() string {
	const rel = "mcp/platform/src/index.ts"
	if wd, err := os.Getwd(); err == nil {
		for _, base := range []string{wd, filepath.Join(wd, ".."), filepath.Join(wd, "../..")} {
			p := filepath.Join(base, rel)
			if _, err := os.Stat(p); err == nil {
				if abs, err := filepath.Abs(p); err == nil {
					return abs
				}
				return p
			}
		}
	}
	if root := os.Getenv("PLATFORM_PROJECT_ROOT"); root != "" {
		p := filepath.Join(root, rel)
		if _, err := os.Stat(p); err == nil {
			return p
		}
	}
	return rel
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
