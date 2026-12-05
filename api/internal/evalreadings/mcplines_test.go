package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// 2026-12-04, the services block's per-line column: MCP calls, bytes and seconds summed by the roster
// domain of each session; a session the roster does not hold is unknown, and before the counters
// reach PROD the readings are unmeasured, not 0.
func TestMCPLineReadings(t *testing.T) {
	w := ClosedWindow(time.Now(), 1) // inside Prometheus retention whenever the test runs
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent(") {
			return nil, nil
		}
		if strings.Contains(expr, "mcp_session_calls_total") {
			return []Sample{
				{Labels: map[string]string{"session": "local_a"}, Value: 40},
				{Labels: map[string]string{"session": "local_b"}, Value: 2},
				{Labels: map[string]string{"session": "local_x"}, Value: 5},
			}, nil
		}
		return nil, nil
	}
	domainOf := func(s string) string {
		return map[string]string{"local_a": "coordination", "local_b": "coordination"}[s]
	}
	got := map[string]Reading{}
	for _, r := range mcpLineReadings(context.Background(), prom, domainOf, w) {
		got[r.Name+"|"+r.Labels["domain"]] = r
	}
	if r := got["mcp_line_calls|coordination"]; r.Value == nil || *r.Value != 42 || r.Samples != 2 {
		t.Fatalf("coordination: %+v", got)
	}
	if r := got["mcp_line_calls|unknown"]; r.Value == nil || *r.Value != 5 {
		t.Fatalf("unknown: %+v", got)
	}
	if r := got["mcp_line_response_bytes|"]; r.Value == nil || *r.Value != 0 {
		t.Fatalf("exported with no call is a measured 0: %+v", r)
	}
	notExported := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent(") {
			return []Sample{{Value: 1}}, nil
		}
		return nil, nil
	}
	for _, r := range mcpLineReadings(context.Background(), notExported, domainOf, w) {
		if r.Value != nil || !strings.Contains(r.Note, "not exported yet") {
			t.Fatalf("not exported must be unmeasured: %+v", r)
		}
	}
}
