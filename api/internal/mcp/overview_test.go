package mcp

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
)

// MCP plan J (2026-12-02): the Console had no view of the MCP servers, their redundancy or naming; the overview
// computes them from tools.json.
func TestBuildOverviewRedundancyAndNaming(t *testing.T) {
	raw := []byte(`{"servers":[
	 {"name":"bifrost-platform","focus":null,"role":"full","tools":["get_cluster_summary","market_data_doctor","platform_mcp_health","wait_for_pipeline_run","get_delivery_run_logs"]},
	 {"name":"bifrost-kubernetes","focus":"kubernetes","role":"slice","tools":["get_cluster_summary","platform_mcp_health"]},
	 {"name":"bifrost-redis","focus":"redis","role":"slice","tools":["get_cluster_summary","platform_mcp_health"]}],
	"tools":[
	 {"name":"get_cluster_summary"},
	 {"name":"market_data_doctor"},
	 {"name":"platform_mcp_health"},
	 {"name":"wait_for_pipeline_run"},
	 {"name":"get_delivery_run_logs"}]}`)
	text := map[string]ToolText{
		"wait_for_pipeline_run": {Description: "Wait for a run.", Params: []string{"run", "revision"}},
		"get_delivery_run_logs": {Description: "A run's logs.", Params: []string{"run_id"}},
	}
	o, err := BuildOverview(raw, text, "fixture", time.Unix(0, 0))
	if err != nil {
		t.Fatal(err)
	}
	if len(o.Redundancy) != 1 || o.Redundancy[0].Tool != "get_cluster_summary" {
		t.Fatalf("only get_cluster_summary is in 2+ slices; the health probe is exempt: %+v", o.Redundancy)
	}
	bad := map[string]bool{}
	for _, n := range o.Naming.NonconformingTools {
		bad[n.Tool] = true
	}
	if !bad["market_data_doctor"] || !bad["platform_mcp_health"] || bad["get_cluster_summary"] {
		t.Fatalf("noun-first names: %+v", o.Naming.NonconformingTools)
	}
	if len(o.Naming.ParamConcepts) != 1 || o.Naming.ParamConcepts[0].Concept != "pipeline run" || o.Naming.ParamConcepts[0].Names["run_id"] != 1 {
		t.Fatalf("pipeline run goes by run and run_id: %+v", o.Naming.ParamConcepts)
	}
	if o.Tools[0].Calls7d != nil || o.Tools[0].Calls7dUnmeasured == "" || o.Coverage != nil || o.CoverageUnmeasured == "" {
		t.Fatal("usage and coverage are null with a reason until joined, never a default")
	}
}

// The embedded tools.json builds an overview listing every server and tool.
func TestBuildOverviewFromEmbeddedTools(t *testing.T) {
	o, err := BuildOverview(toolsJSON, nil, "none", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	if len(o.Servers) < 4 || len(o.Tools) < 100 {
		t.Fatalf("servers %d, tools %d", len(o.Servers), len(o.Tools))
	}
}

// Origin: 2026-12-02, the overview's sessions: a session at behind 0 is
// current, more is behind, one that could not count is unknown; none seen is
// an empty list, not null.
func TestSessionsOverviewCounts(t *testing.T) {
	zero, two := 0, 2
	o := SessionsOverview([]httpmetrics.MCPSession{{Session: "a", Behind: &zero}, {Session: "b", Behind: &two}, {Session: "c"}}, time.Time{})
	if o.Current != 1 || o.Behind != 1 || o.Unknown != 1 || len(o.Items) != 3 || o.Rule == "" {
		t.Fatalf("%+v", o)
	}
	if e := SessionsOverview(nil, time.Time{}); e.Items == nil || e.Current+e.Behind+e.Unknown != 0 {
		t.Fatalf("%+v", e)
	}
}
