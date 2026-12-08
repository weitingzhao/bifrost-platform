package mcp

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
)

// MCP plan J (2026-12-02): the Console had no view of the MCP servers or their naming; the overview computes
// them from tools.json. LANE-MCPTIDY 2026-12-08: the naming verdicts come from tools.json's naming section
// (gen:tools against mcp/platform/naming.json) unchanged; the overview no longer judges names itself.
func TestBuildOverviewNamingProbesAndParams(t *testing.T) {
	raw := []byte(`{"servers":[
	 {"name":"bifrost-platform","focus":null,"role":"full","tools":["market_data_doctor","wait_for_pipeline_run","get_delivery_run_logs"]}],
	"tools":[
	 {"name":"market_data_doctor"},
	 {"name":"wait_for_pipeline_run"},
	 {"name":"get_delivery_run_logs"}],
	"naming":{"rules":"mcp/platform/naming.json","findings":[{"probe":"verb","tool":"market_data_doctor","why":"noun first"}]}}`)
	text := map[string]ToolText{
		"wait_for_pipeline_run": {Description: "Wait for a run.", Params: []string{"run", "revision"}},
		"get_delivery_run_logs": {Description: "A run's logs.", Params: []string{"run_id"}},
	}
	o, err := BuildOverview(raw, text, "fixture", time.Unix(0, 0))
	if err != nil {
		t.Fatal(err)
	}
	var probes struct {
		Findings []struct{ Probe, Tool string } `json:"findings"`
	}
	if err := json.Unmarshal(o.NamingProbes, &probes); err != nil || len(probes.Findings) != 1 || probes.Findings[0].Tool != "market_data_doctor" {
		t.Fatalf("naming_probes is tools.json's naming section unchanged: %s %v", o.NamingProbes, err)
	}
	if len(o.Naming.ParamConcepts) != 1 || o.Naming.ParamConcepts[0].Concept != "pipeline run" || o.Naming.ParamConcepts[0].Names["run_id"] != 1 {
		t.Fatalf("pipeline run goes by run and run_id: %+v", o.Naming.ParamConcepts)
	}
	if o.Tools[0].Calls7d != nil || o.Tools[0].Calls7dUnmeasured == "" || o.Coverage != nil || o.CoverageUnmeasured == "" {
		t.Fatal("usage and coverage are null with a reason until joined, never a default")
	}
	if o2, _ := BuildOverview([]byte(`{"servers":[],"tools":[]}`), nil, "none", time.Unix(0, 0)); string(o2.NamingProbes) != "null" {
		t.Fatalf("no naming section reads null, never a made-up verdict: %s", o2.NamingProbes)
	}
}

// The embedded tools.json: the overview's naming_probes equal its naming section (acceptance of the LANE-MCPTIDY handover).
func TestBuildOverviewNamingMatchesToolsJSON(t *testing.T) {
	o, err := BuildOverview(toolsJSON, nil, "none", time.Now())
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Naming any `json:"naming"`
	}
	if err := json.Unmarshal(toolsJSON, &doc); err != nil || doc.Naming == nil {
		t.Fatalf("tools.json has no naming section: %v", err)
	}
	var got any
	if err := json.Unmarshal(o.NamingProbes, &got); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(got, doc.Naming) {
		t.Fatal("naming_probes differ from tools.json naming")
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
