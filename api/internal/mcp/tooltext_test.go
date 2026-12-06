package mcp

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

func resetToolText(t *testing.T) {
	t.Helper()
	reset := func() {
		toolTextCache.Lock()
		toolTextCache.key, toolTextCache.text, toolTextCache.source = "", nil, ""
		toolTextCache.Unlock()
	}
	reset()
	t.Cleanup(reset)
}

// TD-612 (2026-12-05): tools.json no longer carries descriptions; the catalog takes them from the file the
// image is built with. A tool the file lacks has an empty description, never a guessed one.
func TestCatalogTakesDescriptionsFromTheToolTextFile(t *testing.T) {
	resetToolText(t)
	path := filepath.Join(t.TempDir(), "tool-text.json")
	doc := `{"servers":[],"tools":[{"name":"gitops_sync_app","description":"Sync an app.","params":["name"],"consequence_note":true}]}`
	if err := os.WriteFile(path, []byte(doc), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ToolTextEnv, path)
	resp := ToolsResponseNow()
	if !strings.Contains(resp.TextSource, path) {
		t.Fatalf("text source %q does not name %s", resp.TextSource, path)
	}
	for _, tool := range resp.Tools {
		switch {
		case tool.Name == "gitops_sync_app" && tool.Description != "Sync an app.":
			t.Fatalf("gitops_sync_app: %q", tool.Description)
		case tool.Name != "gitops_sync_app" && tool.Description != "":
			t.Fatalf("%s has a description the file does not hold: %q", tool.Name, tool.Description)
		}
	}
}

// Control: a missing file is no text and a reason, not a failure of the directory.
func TestCatalogWithoutToolTextSaysWhy(t *testing.T) {
	resetToolText(t)
	t.Setenv(ToolTextEnv, filepath.Join(t.TempDir(), "absent.json"))
	resp := ToolsResponseNow()
	if len(resp.Tools) < 100 || !strings.HasPrefix(resp.TextSource, "none: ") {
		t.Fatalf("tools %d, source %q", len(resp.Tools), resp.TextSource)
	}
}

// TD-612 acceptance: GET /api/v1/mcp/tools and /overview give every tool a description, the one its
// registration carries now. Runs the MCP server's dump from this checkout; skipped where node or the
// checkout's node_modules are missing (the Go-only CI job).
func TestHTTPDescriptionsAreTheRegisteredOnes(t *testing.T) {
	dir := checkoutMCPDir()
	if dir == "" {
		t.Skip("no mcp/platform checkout")
	}
	if _, err := exec.LookPath("npx"); err != nil {
		t.Skip("no npx")
	}
	if _, err := os.Stat(filepath.Join(dir, "node_modules")); err != nil {
		t.Skip("mcp/platform has no node_modules")
	}
	resetToolText(t)
	t.Setenv(ToolTextEnv, "")
	// The registrations, dumped apart from the server under test.
	want, source := dumpToolText(dir)
	if want == nil {
		t.Fatal(source)
	}
	h := NewHandler()
	get := func(path string, handle http.HandlerFunc, v any) {
		rec := httptest.NewRecorder()
		handle(rec, httptest.NewRequest(http.MethodGet, path, nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
		}
		if err := json.Unmarshal(rec.Body.Bytes(), v); err != nil {
			t.Fatal(err)
		}
	}
	var tools ToolsResponse
	get("/api/v1/mcp/tools", h.HandleTools, &tools)
	var overview Overview
	get("/api/v1/mcp/overview", h.HandleOverview, &overview)
	if len(tools.Tools) != len(want) || len(overview.Tools) != len(want) {
		t.Fatalf("tools %d, overview %d, registered %d", len(tools.Tools), len(overview.Tools), len(want))
	}
	for _, tool := range tools.Tools {
		if tool.Description == "" || tool.Description != want[tool.Name].Description {
			t.Errorf("/tools %s: %q, registered %q", tool.Name, tool.Description, want[tool.Name].Description)
		}
	}
	for _, tool := range overview.Tools {
		if tool.Description == "" || tool.Description != want[tool.Name].Description {
			t.Errorf("/overview %s: %q, registered %q", tool.Name, tool.Description, want[tool.Name].Description)
		}
	}
}
