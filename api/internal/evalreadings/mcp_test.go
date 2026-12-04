package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// 2026-12-02, the metrics line's definition for the MCP evaluation: calls per tool, harness and status;
// the failure ratio counts 5xx over 2xx+5xx and leaves 4xx (the caller's side) out of both.
func TestMCPToolReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 7)
	var asked []string
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		asked = append(asked, expr)
		if strings.Contains(expr, "timestamp(") {
			return []Sample{{Labels: map[string]string{"tool": "send_message"}, Value: float64(w.To.Unix() - 600)}}, nil
		}
		return []Sample{
			{Labels: map[string]string{"tool": "send_message", "harness": "claude", "status": "2xx"}, Value: 18},
			{Labels: map[string]string{"tool": "send_message", "harness": "codex", "status": "5xx"}, Value: 2},
			{Labels: map[string]string{"tool": "send_message", "harness": "claude", "status": "4xx"}, Value: 7},
			{Labels: map[string]string{"tool": "drain_node", "harness": "claude", "status": "2xx"}, Value: 1},
		}, nil
	}
	rs := mcpToolReadings(context.Background(), prom, w)
	byKey := map[string]Reading{}
	for _, r := range rs {
		byKey[r.Name+"|"+r.Labels["tool"]+"|"+r.Labels["harness"]+"|"+r.Labels["status"]] = r
	}
	if r := byKey["mcp_tool_calls|send_message|codex|5xx"]; r.Value == nil || *r.Value != 2 {
		t.Fatalf("calls: %+v", rs)
	}
	if r := byKey["mcp_tool_failure_ratio|send_message||"]; r.Value == nil || *r.Value != 0.1 || r.Samples != 20 {
		t.Fatalf("send_message ratio must be 2/20, 4xx left out: %+v", r)
	}
	if r := byKey["mcp_tool_failure_ratio|drain_node||"]; r.Status != StatusTooFew {
		t.Fatalf("one call is too few for a ratio: %+v", r)
	}
	if r := byKey["mcp_tool_last_called|send_message||"]; r.Value == nil || *r.Value != float64(w.To.Unix()-600) || r.Unit != "unix_seconds" {
		t.Fatalf("last called: %+v", r)
	}
	if !strings.Contains(asked[1], "[2m]) > 0))["+itoa(int64(w.To.Sub(w.From).Seconds()))+"s:1m] @ "+itoa(w.To.Unix())) {
		t.Fatalf("last-called query: %s", asked[1])
	}
	if !strings.Contains(asked[0], "@ "+itoa(w.To.Unix())) || !strings.Contains(asked[0], `namespace="bifrost-platform-prod"`) {
		t.Fatalf("query: %s", asked[0])
	}
}

// Before the counter is exported the readings are unmeasured; once exported with no call, a measured 0.
func TestMCPToolReadingsNotExportedVersusNoCalls(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	notExported := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent(") {
			return []Sample{{Value: 1}}, nil
		}
		return nil, nil
	}
	rs := mcpToolReadings(context.Background(), notExported, w)
	if rs[0].Value != nil || !strings.Contains(rs[0].Note, "not exported yet") {
		t.Fatalf("not exported must be unmeasured: %+v", rs[0])
	}
	noCalls := func(context.Context, string) ([]Sample, error) { return nil, nil }
	rs = mcpToolReadings(context.Background(), noCalls, w)
	if rs[0].Value == nil || *rs[0].Value != 0 || rs[0].Status != StatusOK {
		t.Fatalf("exported with no call is a measured 0: %+v", rs[0])
	}
}
