package httpmetrics

// MCP plan A (2026-12-02): platform requests were counted per route only, so no reading could say which MCP
// tool was called how often or by which harness.

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
)

func toolServer(m *Metrics) *chi.Mux {
	r := chi.NewRouter()
	r.Use(m.Middleware(r))
	r.Get("/api/v1/x", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	r.Get("/api/v1/bad", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusBadRequest) })
	return r
}

func call(t *testing.T, r http.Handler, path string, headers map[string]string) {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, path, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	r.ServeHTTP(httptest.NewRecorder(), req)
}

func rendered(m *Metrics) string {
	var b strings.Builder
	m.Write(&b)
	return b.String()
}

func TestToolCallsCountKnownToolAndHarness(t *testing.T) {
	m := New()
	m.SetMCPTools([]string{"send_message"})
	r := toolServer(m)
	call(t, r, "/api/v1/x", map[string]string{toolHeader: "send_message", harnessHeader: "codex"})
	call(t, r, "/api/v1/bad", map[string]string{toolHeader: "send_message", harnessHeader: "claude"})
	out := rendered(m)
	for _, want := range []string{
		`mcp_tool_calls_total{tool="send_message",harness="codex",status="2xx"} 1`,
		`mcp_tool_calls_total{tool="send_message",harness="claude",status="4xx"} 1`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("missing %s in\n%s", want, out)
		}
	}
}

func TestToolCallsNameOutsideCatalogIsOther(t *testing.T) {
	m := New()
	m.SetMCPTools([]string{"send_message"})
	call(t, toolServer(m), "/api/v1/x", map[string]string{toolHeader: "made_up_tool", harnessHeader: "claude"})
	if out := rendered(m); !strings.Contains(out, `mcp_tool_calls_total{tool="other",harness="claude",status="2xx"} 1`) || strings.Contains(out, "made_up_tool") {
		t.Fatalf("a name outside the catalog must count as other:\n%s", out)
	}
}

func TestToolCallsNotCountedWithoutHeader(t *testing.T) {
	m := New()
	m.SetMCPTools([]string{"send_message"})
	call(t, toolServer(m), "/api/v1/x", nil)
	if out := rendered(m); strings.Contains(out, "mcp_tool_calls_total{") {
		t.Fatalf("a request without the tool header must not be counted:\n%s", out)
	}
}

// Positive control for the harness bound: an invalid harness is counted, but as other.
func TestToolCallsInvalidHarnessIsOther(t *testing.T) {
	m := New()
	m.SetMCPTools([]string{"send_message"})
	call(t, toolServer(m), "/api/v1/x", map[string]string{toolHeader: "send_message", harnessHeader: "evil\"label"})
	if out := rendered(m); !strings.Contains(out, `mcp_tool_calls_total{tool="send_message",harness="other",status="2xx"} 1`) {
		t.Fatalf("an invalid harness must count as other:\n%s", out)
	}
}
