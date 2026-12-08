package catalog

import (
	"encoding/json"
	"testing"
	"time"
)

// Test source: m_01M9BPK5F6 (the SDK map block: the structure standard with
// a best that only moves toward its target, so a step back shows; record
// only) and m_01M9BPTPWA (the MCP line: a tools.json entry may say no_route
// with a reason, and such a tool is judged, not a gap).
func TestStandardRowsBestAndNoRouteKept(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
 {"id":"foundation","contracts":{
   "request_response":[{"method":"GET","path":"/api/v1/catalog/status"}],
   "commands":[{"kind":"mcp_tool","name":"get_status","routes":["/api/v1/catalog/status"]},
     {"kind":"mcp_tool","name":"get_context","routes":["/api/v1/context"]},
     {"kind":"mcp_tool","name":"get_brief"},
     {"kind":"mcp_tool","name":"send_it","routes":["/api/v1/context"],"split_kept":"sends through delivery's open route, one way"}]}},
 {"id":"delivery","contracts":{"request_response":[{"method":"GET","path":"/api/v1/context"}]}},
 {"id":"ui","tier":1,"contracts":{"commands":[{"kind":"mcp_tool","name":"put_note","routes":["/api/v1/catalog/status"]}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	tools := capToolsDoc{Tools: []capToolEntry{
		{Name: "get_status", Route: "GET /api/v1/catalog/status"},
		{Name: "get_context", Route: "GET /api/v1/context"},
		{Name: "get_brief", NoRoute: "reads the routes its blocks name"},
		{Name: "get_bare"},
		{Name: "put_note", Route: "PUT /api/v1/catalog/status"},
	}}
	seats := []Seat{{Seat: "0-2", Domain: "foundation", Kind: "owner"}, {Seat: "3-4", Domain: "delivery", Kind: "owner"}}
	shape := &Shape{Measured: true, Domains: []DomainShape{{ID: "foundation", Verdict: "big"}, {ID: "delivery", Verdict: "ok"}}}
	st := &Status{Shape: shape, References: []Reference{{Kind: "import", Unregistered: 2}, {Kind: "import", WrongWay: true, ProdImports: 3}, {Kind: "event", Unregistered: 9}}}
	in := capInputs{Domains: domains, Seats: seats, Tools: &tools, Status: st,
		Live:  map[string]string{"get_status": "p", "get_context": "p", "get_brief": "p", "get_bare": "p", "put_note": "p"},
		Calls: map[string]RouteCount{"/api/v1/catalog/status": {Total: 1}}}
	c := buildCapabilities(in, time.Unix(0, 0))

	if g := c.Gaps; g.NoRoute.Count != 1 || g.NoRoute.Names[0] != "get_bare" || len(g.NoRouteKept) != 1 || g.NoRouteKept[0].Tool != "get_brief" {
		t.Fatalf("no_route: %+v kept %+v", g.NoRoute, g.NoRouteKept)
	}
	row := map[string]CapStandard{}
	for _, r := range c.Standard {
		row[r.ID] = r
	}
	if len(c.Standard) != 11 {
		t.Fatalf("eleven rows (S8 is the block's, not structure): %d", len(c.Standard))
	}
	val := func(id string) int {
		r := row[id]
		if !r.Measured || r.Value == nil {
			t.Fatalf("%s not measured: %+v", id, r)
		}
		return *r.Value
	}
	if len(c.ToolSplitsKept) != 1 || c.ToolSplitsKept[0].Tool != "send_it" {
		t.Fatalf("a split with a kept reason is listed apart, not counted: %+v", c.ToolSplitsKept)
	}
	// put_note (ui, tier 1) calls down to the base's route: layering, not a split
	if val("S4") != 1 || val("S5") != 1 || val("S6") != 1 || val("S9") != 1 || val("S10") != 0 || val("S11") != 5 {
		t.Fatalf("rows: %+v", c.Standard)
	}
	if r := row["S12"]; r.Measured || r.Value != nil || r.Why == "" {
		t.Errorf("table reads are not measured, not 0: %+v", r)
	}
	if r := row["S7"]; r.Measured {
		t.Errorf("no naming section: unknown: %+v", r)
	}

	// best only moves toward the target; a worse value says it stepped back
	bests := map[string]standardBest{}
	t0, t1 := time.Unix(100, 0), time.Unix(200, 0)
	applyStandardBest(c.Standard, bests, t0)
	if b := bests["S6"]; b.Best != 1 || !b.BestAt.Equal(t0) {
		t.Fatalf("first best: %+v", b)
	}
	better := buildCapabilities(capInputs{Domains: domains, Seats: seats, Tools: &tools, Status: st, Live: in.Live,
		Calls: map[string]RouteCount{"/api/v1/catalog/status": {Total: 1}, "/api/v1/context": {Total: 1}}}, t1).Standard
	applyStandardBest(better, bests, t1)
	if b := bests["S6"]; b.Best != 0 || !b.BestAt.Equal(t1) {
		t.Fatalf("improved best: %+v", b)
	}
	worse := buildCapabilities(in, t1).Standard
	applyStandardBest(worse, bests, time.Unix(300, 0))
	for _, r := range worse {
		if r.ID == "S6" && (*r.Best != 0 || *r.Value != 1 || !r.BestAt.Equal(t1) || r.Why[:12] != "stepped back") {
			t.Errorf("a step back keeps the best and says so: %+v", r)
		}
	}

	// control: no status this round leaves the shape and import rows unmeasured
	for _, r := range buildCapabilities(capInputs{Domains: domains, Seats: seats}, t0).Standard {
		if (r.ID == "S9" || r.ID == "S10" || r.ID == "S11") && r.Measured {
			t.Errorf("%s measured without a status: %+v", r.ID, r)
		}
	}
}
