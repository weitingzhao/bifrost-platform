package evalreadings

import (
	"context"
	"fmt"
	"math"
	"sort"
	"strings"
)

// mcpLineReadings: MCP use per line, from platform-api's per-session counters
// mcp_session_{calls,response_bytes,duration_seconds}_total{session,harness}.
// A session (local_…) is put on its line by the seat roster (DomainOf);
// unknown when the roster holds no domain for it.
//
//	mcp_line_calls{domain}:            round(increase(calls[window] @ end)), summed over the line's sessions
//	mcp_line_response_bytes{domain}:   the same for the body bytes the platform wrote back
//	mcp_line_duration_seconds{domain}: the same for the seconds the calls took (a long poll counts its wait)
//
// Each is unmeasured with "not exported yet" until its counter reaches PROD.
func mcpLineReadings(ctx context.Context, prom Prom, domainOf DomainOf, w Window) []Reading {
	type q struct{ name, unit, series string }
	qs := []q{
		{"mcp_line_calls", "count", "mcp_session_calls_total"},
		{"mcp_line_response_bytes", "bytes", "mcp_session_response_bytes_total"},
		{"mcp_line_duration_seconds", "seconds", "mcp_session_duration_seconds_total"},
	}
	span := int(w.To.Sub(w.From).Seconds())
	ns := `{namespace="bifrost-platform-prod"}`
	var out []Reading
	for _, x := range qs {
		d := lineDef("Prometheus "+x.series+" of platform-api (api/internal/httpmetrics), namespace bifrost-platform-prod",
			"round(increase("+x.series+"[window] @ end)) by session, summed by the session's domain")
		d.Version, d.Code = MCPDefinitionVersion, "api/internal/evalreadings/mcplines.go"
		none := func(note string) Reading {
			return finish(Reading{Name: x.name, Unit: x.unit, Window: w, Definition: d, Note: note}, false)
		}
		if prom == nil {
			out = append(out, none("Prometheus is not reachable from this platform"))
			continue
		}
		if outsideRetention(w) {
			out = append(out, none("Prometheus keeps 10 days"))
			continue
		}
		vals, err := prom(ctx, fmt.Sprintf(`round(sum by (session) (increase(%s%s[%ds] @ %d)))`, x.series, ns, span, w.To.Unix()))
		if err != nil {
			out = append(out, none("Prometheus query failed: "+err.Error()))
			continue
		}
		byLine := map[string]float64{}
		sessions := map[string]int{}
		for _, s := range vals {
			if math.IsNaN(s.Value) || s.Value <= 0 {
				continue
			}
			line := lineUnknown
			if sess := strings.TrimPrefix(s.Labels["session"], "thread:"); sess != "" && domainOf != nil {
				if dm := domainOf(sess); dm != "" {
					line = dm
				}
			}
			byLine[line] += s.Value
			sessions[line]++
		}
		if len(byLine) == 0 {
			absent, err := prom(ctx, fmt.Sprintf(`absent(%s%s @ %d)`, x.series, ns, w.To.Unix()))
			switch {
			case err != nil:
				out = append(out, none("Prometheus query failed: "+err.Error()))
			case len(absent) > 0:
				out = append(out, none(x.series+" is not exported yet"))
			default:
				v := 0.0
				out = append(out, Reading{Name: x.name, Unit: x.unit, Window: w, Definition: d, Value: &v, Status: StatusOK, Provenance: "system", Note: "no MCP call in the window"})
			}
			continue
		}
		lines := make([]string, 0, len(byLine))
		for l := range byLine {
			lines = append(lines, l)
		}
		sort.Strings(lines)
		for _, l := range lines {
			v := math.Round(byLine[l]*1000) / 1000
			out = append(out, Reading{Name: x.name, Labels: map[string]string{"domain": l}, Value: &v, Unit: x.unit, Samples: sessions[l], Window: w, Definition: d, Status: StatusOK, Provenance: "system"})
		}
	}
	return out
}
