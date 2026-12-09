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
// Test source: m_01M9BXSJZ3 (the SDK map block: every 0 read as "the design
// is done"; rows for how far the domain cut is from the ideal).
func TestStandardDistanceRows(t *testing.T) {
	c := &Capabilities{Measured: true,
		Lines: []CapLine{
			{Seat: "a", Domains: []string{"coordination", "plan"}, Routes: []CapRoute{{Method: "GET", Path: "/api/v1/agentrt/x"}}},
			{Seat: "b", Domains: []string{"coordination"}, Slices: []CapSlice{{Seat: "b", Domain: "foundation"}}, Routes: []CapRoute{{Method: "GET", Path: "/api/v1/catalog/y"}}},
			{Seat: "c", Domains: []string{"coordination", "foundation"}},
		},
		PrefixSpread: []CapPrefix{{Prefix: "/api/v1/agentrt", Domains: map[string]int{"coordination": 2, "plan": 1}}},
	}
	st := &Status{Shape: &Shape{Measured: true, Packages: 10, Domains: []DomainShape{{ID: "foundation", PackageShare: 0.4}, {ID: "plan", PackageShare: 0.1}}}}
	row := map[string]CapStandard{}
	for _, r := range standardRows(c, []string{}, nil, st, standardOf{}) {
		row[r.ID] = r
	}
	if r := row["S13"]; !r.Measured || *r.Value != 2 || *r.Of != 3 || r.Why != "lines[].domains and slices: coordination 3 lines; foundation 2 lines" {
		t.Errorf("S13: %+v", r)
	}
	if r := row["S14"]; *r.Value != 40 || r.Target != 33 || *r.Of != 10 {
		t.Errorf("S14: %+v", r)
	}
	if r := row["S15"]; *r.Value != 1 || *r.Of != 2 {
		t.Errorf("S15: %+v", r)
	}
	byID := map[string]CapStandard{}
	for _, r := range standardRows(c, nil, nil, nil, standardOf{}) {
		byID[r.ID] = r
	}
	if byID["S14"].Measured || byID["S16"].Measured {
		t.Errorf("without a shape or domain pages: unknown, not 0: %+v %+v", byID["S14"], byID["S16"])
	}
}

// Test source: m_01M9BYB1SQ (the SDK map block: one read shows domain ->
// meaning -> line -> the card's business promise; S16 counts the domains
// with no about).
func TestCapabilitiesDomainSensesAndCards(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"foundation","name":"Foundation"},{"id":"delivery","name":"Delivery"}]`), &domains); err != nil {
		t.Fatal(err)
	}
	in := capInputs{Domains: domains,
		Seats:  []Seat{{Seat: "0-2", Domain: "foundation", Kind: "owner"}, {Seat: "3-4", Domain: "delivery", Kind: "owner"}},
		Senses: map[string]CapDomainSense{"delivery": {About: "ships", TasksCount: 2, Self: true}},
		Cards:  map[string]CapCard{"0-2": {ForBusiness: "answers who owns X", Serves: "plan"}}}
	c := buildCapabilities(in, time.Unix(0, 0))
	if len(c.Domains) != 2 || c.Domains[0].ID != "foundation" || c.Domains[0].Name != "Foundation" || c.Domains[0].About != "" ||
		c.Domains[1].About != "ships" || c.Domains[1].TasksCount != 2 || !c.Domains[1].Self || len(c.Domains[1].Lines) != 1 || c.Domains[1].Lines[0] != "3-4" {
		t.Fatalf("domains: %+v", c.Domains)
	}
	for _, l := range c.Lines {
		if (l.Seat == "0-2") != (l.Card != nil) {
			t.Errorf("card of %s: %+v", l.Seat, l.Card)
		}
	}
	for _, r := range c.Standard {
		if r.ID == "S16" && (r.Value == nil || *r.Value != 1 || *r.Of != 2) {
			t.Errorf("S16: %+v", r)
		}
	}
}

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
	if len(c.Standard) != 15 {
		t.Fatalf("fifteen rows (S8 is the block's, not structure): %d", len(c.Standard))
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
	// m_01M9BXSJZ3: each measured row says how many it looked at
	if r := row["S6"]; r.Of == nil || *r.Of != 2 || r.OfWhat == "" {
		t.Errorf("S6 of the contract GET routes: %+v", r)
	}
	if r := row["S9"]; r.Of == nil || *r.Of != 2 {
		t.Errorf("S9 of the shaped domains: %+v", r)
	}
	if val("S13") != 0 || val("S15") != 0 || *row["S15"].Of != 2 || row["S14"].Target != 33 {
		t.Errorf("distance rows: %+v %+v %+v", row["S13"], row["S14"], row["S15"])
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
