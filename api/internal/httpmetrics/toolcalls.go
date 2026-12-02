package httpmetrics

import (
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
)

// MCP tool calls (MCP plan A, standard 1): the platform MCP server names the tool and the harness on every
// request it makes for a tool (X-Bifrost-MCP-Tool, X-Bifrost-Harness), and the middleware counts them once,
// next to http_requests_total:
//
//	mcp_tool_calls_total{tool,harness,status}   counter, status is the class ("4xx")
//
// The headers are claims anyone can send. The count is a reading only: it decides no permission and feeds
// no check. Labels stay bounded: tool is a name from the MCP catalog (SetMCPTools, read once at startup) or
// "other"; harness is claude, codex or other.
const (
	toolHeader    = "X-Bifrost-MCP-Tool"
	harnessHeader = "X-Bifrost-Harness"
	otherLabel    = "other"
)

var harnesses = map[string]bool{"claude": true, "codex": true}

type toolCallKey struct{ tool, harness, status string }

type toolCalls struct {
	mu    sync.RWMutex
	names map[string]bool
	count map[toolCallKey]*atomic.Uint64
}

// SetMCPTools fixes the tool names counted by name; any other name is counted as "other".
func (m *Metrics) SetMCPTools(names []string) {
	set := make(map[string]bool, len(names))
	for _, n := range names {
		set[n] = true
	}
	m.tools.mu.Lock()
	m.tools.names = set
	m.tools.mu.Unlock()
}

// recordTool files one finished request that named an MCP tool; requests without the header are not counted.
func (m *Metrics) recordTool(r *http.Request, status int) {
	tool := strings.TrimSpace(r.Header.Get(toolHeader))
	if tool == "" {
		return
	}
	class := status / 100
	if class < 1 || class >= len(statusClasses) {
		return
	}
	harness := strings.TrimSpace(r.Header.Get(harnessHeader))
	if !harnesses[harness] {
		harness = otherLabel
	}
	t := &m.tools
	t.mu.RLock()
	if !t.names[tool] {
		tool = otherLabel
	}
	k := toolCallKey{tool, harness, statusClasses[class]}
	c := t.count[k]
	t.mu.RUnlock()
	if c == nil {
		t.mu.Lock()
		if t.count == nil {
			t.count = map[toolCallKey]*atomic.Uint64{}
		}
		if c = t.count[k]; c == nil {
			c = new(atomic.Uint64)
			t.count[k] = c
		}
		t.mu.Unlock()
	}
	c.Add(1)
}

func (m *Metrics) writeTools(b *strings.Builder) {
	t := &m.tools
	t.mu.RLock()
	keys := make([]toolCallKey, 0, len(t.count))
	for k := range t.count {
		keys = append(keys, k)
	}
	vals := make(map[toolCallKey]uint64, len(keys))
	for _, k := range keys {
		vals[k] = t.count[k].Load()
	}
	t.mu.RUnlock()
	sort.Slice(keys, func(a, c int) bool {
		x, y := keys[a], keys[c]
		if x.tool != y.tool {
			return x.tool < y.tool
		}
		if x.harness != y.harness {
			return x.harness < y.harness
		}
		return x.status < y.status
	})
	b.WriteString("# HELP mcp_tool_calls_total Platform requests made by the MCP server for a tool, by tool, harness and status class.\n")
	b.WriteString("# TYPE mcp_tool_calls_total counter\n")
	for _, k := range keys {
		fmt.Fprintf(b, "mcp_tool_calls_total{tool=%q,harness=%q,status=%q} %d\n", k.tool, k.harness, k.status, vals[k])
	}
}
