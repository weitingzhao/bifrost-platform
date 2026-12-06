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

// fullToolText writes a text file for every tool in tools.json, each described "About <name>.", and points
// ToolTextEnv at it; edit changes the document first.
func fullToolText(t *testing.T, edit func(tools []map[string]any) []map[string]any) string {
	t.Helper()
	var tools []map[string]any
	for _, st := range structureTools() {
		tools = append(tools, map[string]any{"name": st.Name, "description": "About " + st.Name + ".", "params": []string{}, "consequence_note": false})
	}
	if edit != nil {
		tools = edit(tools)
	}
	raw, err := json.Marshal(map[string]any{"servers": []any{}, "tools": tools})
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "tool-text.json")
	if err := os.WriteFile(path, raw, 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv(ToolTextEnv, path)
	return path
}

// TD-612 (2026-12-05): tools.json no longer carries descriptions; the catalog takes them from the file the
// image is built with.
func TestCatalogTakesDescriptionsFromTheToolTextFile(t *testing.T) {
	resetToolText(t)
	path := fullToolText(t, nil)
	resp := ToolsResponseNow()
	if !strings.Contains(resp.TextSource, path) {
		t.Fatalf("text source %q does not name %s", resp.TextSource, path)
	}
	for _, tool := range resp.Tools {
		if tool.Description != "About "+tool.Name+"." {
			t.Fatalf("%s: %q", tool.Name, tool.Description)
		}
	}
	rec := httptest.NewRecorder()
	NewHandler().HandleTools(rec, httptest.NewRequest(http.MethodGet, "/api/v1/mcp/tools", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("matching text: %d %s", rec.Code, rec.Body)
	}
}

// TD-612 (2026-12-06, from the B copy of the A/B comparison, 12-audit/I7): text that does not belong to this
// binary's tools.json, a tool short, one extra or one without a description, is a build of two revisions;
// /tools and /overview answer 503 and name the difference instead of serving it. The test above is the
// control: the same file whole answers 200.
func TestToolTextThatDoesNotMatchToolsJSONIs503(t *testing.T) {
	cases := map[string]func([]map[string]any) []map[string]any{
		"not in the text": func(ts []map[string]any) []map[string]any { return ts[1:] },
		"not in tools.json": func(ts []map[string]any) []map[string]any {
			return append(ts, map[string]any{"name": "no_such_tool", "description": "x"})
		},
		"without a description": func(ts []map[string]any) []map[string]any { ts[0]["description"] = " "; return ts },
	}
	for label, edit := range cases {
		t.Run(label, func(t *testing.T) {
			resetToolText(t)
			fullToolText(t, edit)
			h := NewHandler()
			for path, handle := range map[string]http.HandlerFunc{"/api/v1/mcp/tools": h.HandleTools, "/api/v1/mcp/overview": h.HandleOverview} {
				rec := httptest.NewRecorder()
				handle(rec, httptest.NewRequest(http.MethodGet, path, nil))
				if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), label) {
					t.Fatalf("%s: %d %s", path, rec.Code, rec.Body)
				}
			}
		})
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
