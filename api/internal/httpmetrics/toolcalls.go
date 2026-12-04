package httpmetrics

import (
	"fmt"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// MCP tool calls (MCP plan A, standard 1): the platform MCP server names the tool and the harness on every
// request it makes for a tool (X-Bifrost-MCP-Tool, X-Bifrost-Harness), and the middleware counts them once,
// next to http_requests_total:
//
//	mcp_tool_calls_total{tool,harness,status}   counter, status is the class ("4xx")
//	mcp_tool_response_bytes_total{tool}         counter, body bytes the platform wrote back
//	mcp_tool_duration_seconds{tool}             histogram, http_request_duration_seconds buckets
//
// Bytes are what the platform answered, before the MCP server reshapes it: close to what the agent
// reads, not equal. Long polls (wait_for_*) land in +Inf by design; their time is still what the agent waited.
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
	cost  map[string]*toolCost
}

// toolCost is one tool's bytes and time, across harness and status.
type toolCost struct {
	bytes   atomic.Uint64
	latency httpLatency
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
func (m *Metrics) recordTool(r *http.Request, status, bytes int, d time.Duration) {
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
	cost := t.cost[tool]
	t.mu.RUnlock()
	if c == nil || cost == nil {
		t.mu.Lock()
		if t.count == nil {
			t.count = map[toolCallKey]*atomic.Uint64{}
			t.cost = map[string]*toolCost{}
		}
		if c = t.count[k]; c == nil {
			c = new(atomic.Uint64)
			t.count[k] = c
		}
		if cost = t.cost[tool]; cost == nil {
			cost = new(toolCost)
			t.cost[tool] = cost
		}
		t.mu.Unlock()
	}
	c.Add(1)
	if bytes > 0 {
		cost.bytes.Add(uint64(bytes))
	}
	cost.latency.observe(d)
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
	costNames := make([]string, 0, len(t.cost))
	costs := make(map[string]*toolCost, len(t.cost))
	for n, c := range t.cost {
		costNames = append(costNames, n)
		costs[n] = c
	}
	t.mu.RUnlock()
	sort.Strings(costNames)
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
	b.WriteString("# HELP mcp_tool_response_bytes_total Response body bytes the platform wrote for MCP tool requests, by tool.\n")
	b.WriteString("# TYPE mcp_tool_response_bytes_total counter\n")
	for _, n := range costNames {
		fmt.Fprintf(b, "mcp_tool_response_bytes_total{tool=%q} %d\n", n, costs[n].bytes.Load())
	}
	b.WriteString("# HELP mcp_tool_duration_seconds Platform time for MCP tool requests, by tool, long polls included.\n")
	b.WriteString("# TYPE mcp_tool_duration_seconds histogram\n")
	for _, n := range costNames {
		h := &costs[n].latency
		var cum uint64
		for j, le := range httpDurationBuckets {
			cum += h.slots[j].Load()
			fmt.Fprintf(b, "mcp_tool_duration_seconds_bucket{tool=%q,le=%q} %d\n", n, strconv.FormatFloat(le, 'g', -1, 64), cum)
		}
		cum += h.slots[len(httpDurationBuckets)].Load()
		fmt.Fprintf(b, "mcp_tool_duration_seconds_bucket{tool=%q,le=\"+Inf\"} %d\n", n, cum)
		fmt.Fprintf(b, "mcp_tool_duration_seconds_sum{tool=%q} %s\n", n, strconv.FormatFloat(time.Duration(h.sumNanos.Load()).Seconds(), 'g', -1, 64))
		fmt.Fprintf(b, "mcp_tool_duration_seconds_count{tool=%q} %d\n", n, cum)
	}
}
