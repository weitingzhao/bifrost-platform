package evalreadings

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
)

// MCPDefinitionVersion is the version of the mcp_tool_* readings.
const MCPDefinitionVersion = "1"

// mcpToolReadings: calls of each platform MCP tool in the window, from platform-api's
// mcp_tool_calls_total{tool,harness,status} (MCP plan A, standard 1). status is the HTTP class of the
// platform request the tool made: 2xx is ok, 5xx is an error of the tool or its upstream, 4xx is the
// caller's side (no or wrong identity, refused, bad arguments) and stays out of the failure ratio's
// numerator and denominator. The counter records no timeout of its own: a timed-out call has no reply
// class. harness is claude, codex or other.
//
//	mcp_tool_calls{tool,harness,status}: round(increase over the window); a tool not called is not listed.
//	mcp_tool_failure_ratio{tool}: 5xx / (2xx + 5xx); too_few below RatioMinSamples.
//	mcp_tool_response_bytes{tool}: round(increase(mcp_tool_response_bytes_total[window])): the body the
//	platform wrote back; the MCP server reshapes it, so it tracks what the agent reads but is not equal.
//	mcp_tool_duration_p50{tool}: histogram_quantile(0.5) of mcp_tool_duration_seconds over the window;
//	a long poll lands in +Inf, so a tool that mostly waits reads as +Inf and is left unlisted.
//	mcp_tool_last_called{tool}: the last minute in the window in which the tool's counter rose, as unix
//	seconds; a tool not called in the window is not listed. A counter's first sample after a pod start
//	shows no rise, so a call that is the first of its series since the restart is not seen.
//
// Before the counter is exported the readings are unmeasured, not 0; once it is exported and nothing
// was called they are a measured 0 (absent() tells the two apart).
func mcpToolReadings(ctx context.Context, prom Prom, w Window) []Reading {
	const calls, ratioName = "mcp_tool_calls", "mcp_tool_failure_ratio"
	d := def("Prometheus mcp_tool_calls_total of platform-api (api/internal/httpmetrics), namespace bifrost-platform-prod",
		"calls: round(increase(mcp_tool_calls_total[window] @ end)) by tool, harness, status; failure ratio: 5xx / (2xx + 5xx) by tool, 4xx in neither")
	d.Version, d.Code = MCPDefinitionVersion, "api/internal/evalreadings/mcp.go"
	both := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: calls, Unit: "count", Window: w, Definition: d, Note: note}, false),
			finish(Reading{Name: ratioName, Unit: "ratio", Window: w, Definition: d, Note: note}, false),
		}
	}
	if prom == nil {
		return both("Prometheus is not reachable from this platform")
	}
	if outsideRetention(w) {
		return both("Prometheus keeps 10 days")
	}
	span := int(w.To.Sub(w.From).Seconds())
	sel := `mcp_tool_calls_total{namespace="bifrost-platform-prod"}`
	vals, err := prom(ctx, fmt.Sprintf(`round(sum by (tool, harness, status) (increase(%s[%ds] @ %d)))`, sel, span, w.To.Unix()))
	if err != nil {
		return both("Prometheus query failed: " + err.Error())
	}
	if len(vals) == 0 {
		absent, err := prom(ctx, fmt.Sprintf(`absent(%s @ %d)`, sel, w.To.Unix()))
		if err != nil {
			return both("Prometheus query failed: " + err.Error())
		}
		if len(absent) > 0 {
			return both("mcp_tool_calls_total is not exported yet")
		}
		v := 0.0
		return []Reading{
			{Name: calls, Unit: "count", Window: w, Definition: d, Value: &v, Status: StatusOK, Provenance: "system", Note: "no MCP tool was called in the window"},
			finish(Reading{Name: ratioName, Unit: "ratio", Window: w, Definition: d, Note: "no MCP tool was called in the window"}, false),
		}
	}
	var out []Reading
	ok, bad := map[string]int{}, map[string]int{}
	for _, s := range vals {
		tool := s.Labels["tool"]
		if tool == "" {
			continue
		}
		n := int(math.Round(s.Value))
		if n == 0 {
			continue
		}
		out = append(out, finish(Reading{Name: calls, Labels: map[string]string{"tool": tool, "harness": s.Labels["harness"], "status": s.Labels["status"]}, Value: count(n), Unit: "count", Samples: n, Window: w, Definition: d}, false))
		switch s.Labels["status"] {
		case "2xx":
			ok[tool] += n
		case "5xx":
			bad[tool] += n
		}
	}
	tools := map[string]bool{}
	for t := range ok {
		tools[t] = true
	}
	for t := range bad {
		tools[t] = true
	}
	for t := range tools {
		den := ok[t] + bad[t]
		out = append(out, finish(Reading{Name: ratioName, Labels: map[string]string{"tool": t}, Value: ratio(bad[t], den), Unit: "ratio", Samples: den, MinSamples: RatioMinSamples, Window: w, Definition: d}, false))
	}
	out = append(out, mcpLastCalled(ctx, prom, w, sel, span)...)
	out = append(out, mcpCost(ctx, prom, w, span)...)
	sort.SliceStable(out, func(i, j int) bool {
		if out[i].Name != out[j].Name {
			return out[i].Name < out[j].Name
		}
		a, b := out[i].Labels, out[j].Labels
		if a["tool"] != b["tool"] {
			return a["tool"] < b["tool"]
		}
		if a["harness"] != b["harness"] {
			return a["harness"] < b["harness"]
		}
		return a["status"] < b["status"]
	})
	return out
}

// mcpLastCalled reads mcp_tool_last_called (see mcpToolReadings), to the minute.
func mcpLastCalled(ctx context.Context, prom Prom, w Window, sel string, span int) []Reading {
	const name = "mcp_tool_last_called"
	d := def("Prometheus mcp_tool_calls_total of platform-api (api/internal/httpmetrics), namespace bifrost-platform-prod",
		"max over the window, at 1m steps, of timestamp(increase(mcp_tool_calls_total[2m]) > 0), by tool")
	d.Version, d.Code = MCPDefinitionVersion, "api/internal/evalreadings/mcp.go"
	vals, err := prom(ctx, fmt.Sprintf(`max by (tool) (max_over_time((timestamp(increase(%s[2m]) > 0))[%ds:1m] @ %d))`, sel, span, w.To.Unix()))
	if err != nil {
		return []Reading{finish(Reading{Name: name, Unit: "unix_seconds", Window: w, Definition: d, Note: "Prometheus query failed: " + err.Error()}, false)}
	}
	var out []Reading
	for _, s := range vals {
		tool := s.Labels["tool"]
		if tool == "" || s.Value <= 0 {
			continue
		}
		v := s.Value
		out = append(out, Reading{Name: name, Labels: map[string]string{"tool": tool}, Value: &v, Unit: "unix_seconds", Samples: 1, Window: w, Definition: d, Status: StatusOK, Provenance: "system"})
	}
	return out
}

// mcpCost reads mcp_tool_response_bytes and mcp_tool_duration_p50 (see mcpToolReadings). Each is
// unmeasured while its series is not exported, a measured absence once it is.
func mcpCost(ctx context.Context, prom Prom, w Window, span int) []Reading {
	type q struct{ name, unit, series, expr, rule string }
	ns := `{namespace="bifrost-platform-prod"}`
	qs := []q{
		{"mcp_tool_response_bytes", "bytes", "mcp_tool_response_bytes_total" + ns,
			fmt.Sprintf(`round(sum by (tool) (increase(mcp_tool_response_bytes_total%s[%ds] @ %d)))`, ns, span, w.To.Unix()),
			"round(increase(mcp_tool_response_bytes_total[window] @ end)) by tool"},
		{"mcp_tool_duration_p50", "seconds", "mcp_tool_duration_seconds_bucket" + ns,
			fmt.Sprintf(`histogram_quantile(0.5, sum by (tool, le) (increase(mcp_tool_duration_seconds_bucket%s[%ds] @ %d)))`, ns, span, w.To.Unix()),
			"histogram_quantile(0.5, increase(mcp_tool_duration_seconds_bucket[window] @ end)) by tool; +Inf and NaN left out"},
	}
	var out []Reading
	for _, x := range qs {
		d := def("Prometheus "+x.series+" of platform-api (api/internal/httpmetrics)", x.rule)
		d.Version, d.Code = MCPDefinitionVersion, "api/internal/evalreadings/mcp.go"
		none := func(note string) Reading {
			return finish(Reading{Name: x.name, Unit: x.unit, Window: w, Definition: d, Note: note}, false)
		}
		vals, err := prom(ctx, x.expr)
		if err != nil {
			out = append(out, none("Prometheus query failed: "+err.Error()))
			continue
		}
		var got []Reading
		for _, s := range vals {
			tool := s.Labels["tool"]
			if tool == "" || math.IsNaN(s.Value) || math.IsInf(s.Value, 0) {
				continue
			}
			v := s.Value
			got = append(got, Reading{Name: x.name, Labels: map[string]string{"tool": tool}, Value: &v, Unit: x.unit, Samples: 1, Window: w, Definition: d, Status: StatusOK, Provenance: "system"})
		}
		if len(got) == 0 {
			absent, err := prom(ctx, fmt.Sprintf(`absent(%s @ %d)`, x.series, w.To.Unix()))
			switch {
			case err != nil:
				got = append(got, none("Prometheus query failed: "+err.Error()))
			case len(absent) > 0:
				got = append(got, none(x.series[:strings.Index(x.series, "{")]+" is not exported yet"))
			default:
				got = append(got, none("no MCP tool was called in the window"))
			}
		}
		out = append(out, got...)
	}
	return out
}
