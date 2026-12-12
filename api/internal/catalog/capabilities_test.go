package catalog

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"
)

// 2026-12-08, the map seat (SDK · Widget's ask for the lines' capabilities
// view, spec capabilities-read-spec.md): a line is an owner seat with its
// domain and also_domains; a domain two seats sit is shared and counted once
// in the totals; routes carry their calls and a 0 is an unused route; a
// contract tool takes its servers and its naming findings from tools.json as
// written (the MCP line's rules, not judged again); a line's flagged and its
// actions by tier are counted here; live tools and tool routes no contract
// names are off the map. The control: requests not read leave calls null and
// unused_routes null, and no naming section leaves the mcp probes null
// (unknown), never 0 by default (LAW-8).
func TestCapabilitiesByLine(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
 {"id":"foundation","contracts":{
   "request_response":[{"method":"GET","path":"/api/v1/catalog/status","handler":"h","consumers":["console"]},{"method":"GET","path":"/api/v1/catalog/quiet"}],
   "commands":[{"kind":"mcp_tool","name":"get_question","routes":["/api/v1/catalog/status"]},{"kind":"mcp_tool","name":"bus_states"},{"kind":"action","id":"scan_now","tier":"B","route":"POST /api/v1/catalog/scan"}],
   "events":[{"type":"catalog.users.changed","guarantee":"durable","consumers":["console"]}],
   "shared_storage":[{"table":"catalog.kept","owner":"api/internal/catalog"}]}},
 {"id":"station","contracts":{"commands":[{"kind":"mcp_tool","name":"list_questions"}]}},
 {"id":"owner","contracts":{}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	var tools capToolsDoc
	if err := json.Unmarshal([]byte(`{
 "servers":[{"name":"bifrost-platform","tools":["get_question","list_questions","bus_states","get_hidden"]},
   {"name":"bifrost-a","tools":["get_question"]},{"name":"bifrost-b","tools":["get_question"]}],
 "tools":[{"name":"get_hidden","route":"GET /api/v1/hidden?x=1"},{"name":"get_question","route":"/api/v1/catalog/status"},{"name":"list_questions"}],
 "naming":{"findings":[{"probe":"verb","tool":"bus_states","why":"bus is not a verb"},
   {"probe":"duplicate","tool":"get_question","why":"two slices","kind":"across_slices","servers":["bifrost-a","bifrost-b"],"home":"bifrost-a"}],
  "unjudged":{"noun_route":["get_question"]},
  "kept":[{"probe":"get_collection","tool":"list_questions","why":"plural","reason":"named before v2"}],
  "outside":[{"server":"bifrost-trade-api","why":"not judged"}]}}`), &tools); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{
		{Seat: "0-2-catalog", Title: "Base · Map", Domain: "foundation", Kind: "owner"},
		{Seat: "11-station", Domain: "station", AlsoDomains: []string{"foundation"}, Kind: "owner"},
		{Seat: "visit-1", Domain: "foundation", Kind: "temporary"},
	}
	in := capInputs{Domains: domains, Seats: seats, Tools: &tools,
		Live:  map[string]string{"get_question": "platform", "list_questions": "platform", "get_hidden": "platform"},
		Calls: map[string]RouteCount{"/api/v1/catalog/status": {Total: 12}}, OffFiles: 3, OffFilesOK: true}
	c := buildCapabilities(in, time.Unix(0, 0))

	if len(c.Lines) != 2 || c.Lines[0].Seat != "0-2-catalog" || c.Lines[1].Seat != "11-station" {
		t.Fatalf("lines: %+v", c.Lines)
	}
	m := c.Lines[0]
	if got := m.Shared["foundation"]; len(got) != 1 || got[0] != "11-station" {
		t.Fatalf("shared: %+v", m.Shared)
	}
	if k := m.Counts; k.Routes != 2 || k.Tools != 2 || k.Actions != 1 || k.Events != 1 || k.Storage != 1 || k.Flagged != 3 || k.Tiers["B"] != 1 {
		t.Fatalf("counts: %+v", m.Counts)
	}
	if m.Routes[0].Calls == nil || *m.Routes[0].Calls != 12 || len(m.Probes.UnusedRoutes) != 1 || m.Probes.UnusedRoutes[0] != "GET /api/v1/catalog/quiet" {
		t.Fatalf("calls and unused: %+v %+v", m.Routes, m.Probes.UnusedRoutes)
	}
	if m.Tools[0].Name != "get_question" || len(m.Tools[0].Servers) != 3 || !m.Tools[0].Live || m.Tools[1].Live {
		t.Fatalf("tools: %+v", m.Tools)
	}
	if len(m.Probes.MCP) != 2 || m.Probes.MCP[0].Tool != "get_question" || m.Probes.MCP[0].Kind != "across_slices" || m.Probes.MCP[1].Probe != "verb" {
		t.Fatalf("probes: %+v", m.Probes)
	}
	// foundation is sat by both lines and counted once; flagged: the unused route and two findings
	if c.Totals != (CapTotals{Lines: 2, Routes: 2, Tools: 3, Actions: 1, Events: 1, Storage: 1, Flagged: 3}) {
		t.Fatalf("totals: %+v", c.Totals)
	}
	if b := c.ByServer["platform"]; b == nil || b.Live != 3 || b.OnLines != 2 {
		t.Fatalf("by server: %+v", c.ByServer)
	}
	if c.MCPUnplaced == nil || c.MCPUnplaced.Count != 0 {
		t.Fatalf("unplaced, all findings on a line: %+v", c.MCPUnplaced)
	}
	g := c.Gaps
	if !slices.Equal(g.Unclaimed.Tools.Names, []string{"get_hidden"}) || !slices.Equal(g.ClaimedAbsent.Tools.Names, []string{"bus_states"}) ||
		!slices.Equal(g.NoRoute.Names, []string{"list_questions"}) || g.ClaimedAbsent.Routes.Measured || g.ClaimedAbsent.Routes.Note == "" {
		t.Fatalf("gaps: %+v", g)
	}
	// A live tool tools.json has no entry for (a server outside it): its route
	// was not read, so it is not counted as having none.
	in.Live["outside_tool"] = "unifi"
	if nr := buildCapabilities(in, time.Unix(0, 0)).Gaps.NoRoute; !slices.Equal(nr.Names, []string{"list_questions"}) {
		t.Fatalf("no_route with a tool outside tools.json: %+v", nr)
	}
	delete(in.Live, "outside_tool")
	// A tool whose contract names a route tools.json lacks: the generator did
	// not read it, so it is route_unread, not no_route.
	if !slices.Equal(g.RouteUnread.Names, []string{}) || !g.RouteUnread.Measured {
		t.Fatalf("route_unread with no contract route: %+v", g.RouteUnread)
	}
	for i := range in.Domains {
		for j := range in.Domains[i].Contracts.Commands {
			if in.Domains[i].Contracts.Commands[j].Name == "list_questions" {
				in.Domains[i].Contracts.Commands[j].Routes = []string{"/api/v1/questions"}
			}
		}
	}
	if g2 := buildCapabilities(in, time.Unix(0, 0)).Gaps; len(g2.NoRoute.Names) != 0 || !slices.Equal(g2.RouteUnread.Names, []string{"list_questions"}) {
		t.Fatalf("route_unread: %+v %+v", g2.NoRoute, g2.RouteUnread)
	}
	if lg := m.Gaps.ClaimedAbsent; !slices.Equal(lg.Tools.Names, []string{"bus_states"}) || lg.Tools.Count != 1 || lg.Routes.Measured {
		t.Fatalf("line gaps: %+v", lg)
	}
	if len(c.NamingKept) != 1 || c.NamingKept[0].Reason != "named before v2" {
		t.Fatalf("kept findings copied as written with their reason: %+v", c.NamingKept)
	}
	if m.Probes.MCP[0].Home != "bifrost-a" || len(c.NamingUnjudged["noun_route"]) != 1 {
		t.Fatalf("home and unjudged copied as written: %+v %+v", m.Probes.MCP[0], c.NamingUnjudged)
	}
	if !c.NamingMeasured || len(c.NamingOutside) != 1 {
		t.Fatalf("naming outside: %+v", c.NamingOutside)
	}
	st := c.Lines[1]
	if len(st.Domains) != 2 || st.Counts.Tools != 3 || st.Counts.Flagged != 3 {
		t.Fatalf("station spans its also_domains: %+v", st)
	}
	// an off-map tool names the domain whose contract holds its route, and its findings
	if e := c.OffMap.ToolEntries; len(e) != 1 || e[0].Name != "get_hidden" || e[0].Route != "/api/v1/hidden" || len(e[0].SuggestedDomains) != 0 {
		t.Fatalf("tool entries: %+v", e)
	}
	in.Live["list_status"] = "platform"
	tools.Tools = append(tools.Tools, capToolEntry{Name: "list_status", Route: "GET /api/v1/catalog/status"})
	tools.Naming.Findings = append(tools.Naming.Findings, CapFinding{Probe: "list_single", Tool: "list_status", Why: "status is one"})
	if e := buildCapabilities(in, time.Unix(0, 0)).OffMap.ToolEntries; len(e) != 2 || e[1].Name != "list_status" || len(e[1].SuggestedDomains) != 1 || e[1].SuggestedDomains[0] != "foundation" || len(e[1].Findings) != 1 {
		t.Fatalf("suggested by route: %+v", e)
	}
	if u := buildCapabilities(in, time.Unix(0, 0)).MCPUnplaced; u == nil || u.Count != 1 || u.Findings[0].Tool != "list_status" {
		t.Fatalf("a finding on a tool no line carries: %+v", u)
	}
	delete(in.Live, "list_status")
	if len(c.DomainsWithoutLine) != 1 || c.DomainsWithoutLine[0] != "owner" {
		t.Fatalf("domains without line: %+v", c.DomainsWithoutLine)
	}
	if c.OffMap.Tools.Count != 1 || c.OffMap.Tools.Names[0] != "get_hidden" || c.OffMap.Routes.Count != 1 || c.OffMap.Routes.Names[0] != "/api/v1/hidden" || c.OffMap.Files.Count != 3 {
		t.Fatalf("off map: %+v", c.OffMap)
	}
	if len(c.OffMap.RouteEntries) != 1 || c.OffMap.RouteEntries[0].Route != "/api/v1/hidden" || len(c.OffMap.RouteEntries[0].Tools) != 1 {
		t.Errorf("route entries name the tools that call the off-map route: %+v", c.OffMap.RouteEntries)
	}
	// a wildcard route of a tool the contracts claim is not an off-map route;
	// the same wildcard called by an off-map tool still is
	saved := tools.Tools
	tools.Tools = append(slices.Clone(saved), capToolEntry{Name: "bus_states", Route: "GET /api/v1/*"})
	if r := buildCapabilities(in, time.Unix(0, 0)).OffMap.Routes; slices.Contains(r.Names, "/api/v1/*") {
		t.Errorf("a claimed tool's wildcard is off the map: %+v", r.Names)
	}
	tools.Tools = append(tools.Tools, capToolEntry{Name: "get_hidden2", Route: "GET /api/v1/*"})
	if r := buildCapabilities(in, time.Unix(0, 0)).OffMap.Routes; !slices.Contains(r.Names, "/api/v1/*") {
		t.Errorf("an off-map tool's wildcard must stay off the map: %+v", r.Names)
	}
	tools.Tools = saved

	// control: calls not read are unknown, not 0; no naming section: mcp probes unknown
	noNaming := tools
	noNaming.Naming = nil
	n := buildCapabilities(capInputs{Domains: domains, Seats: seats, Tools: &noNaming, Calls: in.Calls}, time.Unix(0, 0))
	if n.NamingMeasured || n.Lines[0].Probes.MCP != nil || n.MCPUnplaced != nil || n.NamingUnjudged != nil {
		t.Fatalf("no naming section: %+v", n.Lines[0].Probes)
	}
	in.Calls, in.CallsWhy = nil, "prometheus down"
	u := buildCapabilities(in, time.Unix(0, 0))
	raw, _ := json.Marshal(u.Lines[0])
	if u.CallsMeasured || u.CallsUnmeasured != "prometheus down" || u.Lines[0].Routes[0].Calls != nil || !strings.Contains(string(raw), `"unused_routes":null`) || u.Lines[0].Counts.Flagged != 2 {
		t.Fatalf("unmeasured calls: %s", raw)
	}
}

// The route serves the kept document; ?line= keeps one line and the whole
// off-map; an unknown line is 404; before a round it says not computed.
func TestCapabilitiesRoute(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	get := func(q string) (int, Capabilities) {
		w := httptest.NewRecorder()
		CapabilitiesRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/catalog/capabilities"+q, nil))
		var c Capabilities
		_ = json.Unmarshal(w.Body.Bytes(), &c)
		return w.Code, c
	}
	if code, c := get(""); code != http.StatusOK || c.Note == "" || c.Measured {
		t.Fatalf("before a round: %d %+v", code, c)
	}
	doc := Capabilities{Version: Version, Measured: true, Lines: []CapLine{{Seat: "a"}, {Seat: "b"}}, OffMap: CapOffMap{Files: CapCount{Measured: true, Count: 4}}}
	raw, _ := json.Marshal(doc)
	if err := s.kept().Write(keptCapabilities, raw); err != nil {
		t.Fatal(err)
	}
	if code, c := get(""); code != http.StatusOK || len(c.Lines) != 2 {
		t.Fatalf("whole: %d %+v", code, c)
	}
	if code, c := get("?line=b"); code != http.StatusOK || len(c.Lines) != 1 || c.Lines[0].Seat != "b" || c.OffMap.Files.Count != 4 {
		t.Fatalf("one line: %d %+v", code, c)
	}
	if code, _ := get("?line=zz"); code != http.StatusNotFound {
		t.Fatalf("unknown line: %d", code)
	}
}

// TestCapabilitiesSlices: line_slices split a shared domain by building,
// path and route; the most specific slice wins, the rest goes to the seats
// sitting the domain without one.
func TestCapabilitiesSlices(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
 {"id":"foundation","buildings":[{"id":"map","paths":["api/internal/catalog"]},{"id":"bus","paths":["api/internal/bus"]}],
  "contracts":{
   "request_response":[
     {"method":"GET","path":"/api/v1/catalog/status","handler":"api/internal/catalog.StatusRoute"},
     {"method":"GET","path":"/api/v1/bus/states","handler":"api/internal/bus/states.Handle"},
     {"method":"GET","path":"/api/v1/cluster/nodes","handler":"api/internal/cluster.Nodes"}],
   "commands":[{"kind":"mcp_tool","name":"get_domain_status","routes":["/api/v1/catalog/status"]},
     {"kind":"mcp_tool","name":"get_bus_states","routes":["/api/v1/bus/states"]},
     {"kind":"mcp_tool","name":"get_bus_extra","routes":["/api/v1/bus/extra"]},
     {"kind":"mcp_tool","name":"get_cluster_nodes","routes":["/api/v1/cluster/nodes"]},
     {"kind":"action","id":"scan_now","tier":"B","route":"POST /api/v1/catalog/status"}],
   "events":[{"type":"catalog.users.changed"}]}},
 {"id":"coordination","contracts":{"request_response":[
     {"method":"GET","path":"/api/v1/agentrt/messages","handler":"api/internal/agentrt.Messages"},
     {"method":"GET","path":"/api/v1/agentrt/messages/{id}","handler":"api/internal/agentrt.Message"},
     {"method":"GET","path":"/api/v1/readings/evaluation","handler":"api/internal/evalreadings.Handle"},
     {"method":"GET","path":"/api/v1/team","handler":"api/internal/agentrt.Team"},
     {"method":"GET","path":"/api/v1/said","handler":"api/internal/said.Stream"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{
		{Seat: "0-foundation-decouple", Domain: "foundation", Kind: "owner"},
		{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"},
		{Seat: "8-2-comm-desk", Domain: "coordination", Kind: "owner"},
		{Seat: "8-3-metrics", Domain: "coordination", Kind: "owner"},
		{Seat: "8-4-cadence", Domain: "coordination", Kind: "owner"},
	}
	sl := []CapSlice{
		{Seat: "0-2-catalog", Domain: "foundation", Buildings: []string{"map"}, Source: "cards/0-2-catalog.yaml owns"},
		// A tool whose route no contract names follows the slice's routes.
		{Seat: "8-2-comm-desk", Domain: "foundation", Buildings: []string{"bus"}, Routes: []string{"/api/v1/bus"}, Source: "cards/8-2-comm-desk.yaml owns"},
		{Seat: "8-2-comm-desk", Domain: "coordination", Routes: []string{"/api/v1/agentrt/messages"}, Source: "cards/8-2-comm-desk.yaml owns"},
		// A path slice under the route slice's handler package loses to the route slice.
		{Seat: "8-3-metrics", Domain: "coordination", Paths: []string{"api/internal/evalreadings", "api/internal/agentrt"}, Source: "cards/8-3-metrics.yaml owns"},
		{Seat: "8-3-metrics", Domain: "foundation", Buildings: []string{"nowhere"}, Source: "x"},
		{Seat: "visit-1", Domain: "foundation", Paths: []string{"api"}, Source: "x"},
		// An empty slice: the line takes nothing of foundation.
		{Seat: "0-foundation-decouple", Domain: "coordination", Source: "letter"},
		{Seat: "8-4-cadence", Domain: "coordination", Source: "letter"},
	}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats, Slices: sl}, time.Unix(0, 0))
	by := map[string]CapLine{}
	for _, l := range c.Lines {
		by[l.Seat] = l
	}
	names := func(l CapLine) (routes, tools []string) {
		for _, r := range l.Routes {
			routes = append(routes, r.Path)
		}
		for _, t := range l.Tools {
			tools = append(tools, t.Name)
		}
		return
	}
	check := func(seat string, wantRoutes, wantTools []string, events int) {
		t.Helper()
		r, tl := names(by[seat])
		if !slices.Equal(r, wantRoutes) || !slices.Equal(tl, wantTools) || len(by[seat].Events) != events {
			t.Errorf("%s: routes %v tools %v events %d, want %v %v %d", seat, r, tl, len(by[seat].Events), wantRoutes, wantTools, events)
		}
	}
	check("0-2-catalog", []string{"/api/v1/catalog/status"}, []string{"get_domain_status"}, 0)
	check("8-2-comm-desk", []string{"/api/v1/agentrt/messages", "/api/v1/agentrt/messages/{id}", "/api/v1/said", "/api/v1/bus/states"}, []string{"get_bus_states", "get_bus_extra"}, 0)
	check("8-3-metrics", []string{"/api/v1/readings/evaluation", "/api/v1/team", "/api/v1/said"}, nil, 0)
	check("0-foundation-decouple", []string{"/api/v1/cluster/nodes"}, []string{"get_cluster_nodes"}, 1)
	// Every coordination seat holds a slice: the unsliced /said goes to them
	// all but the one whose slice is empty.
	check("8-4-cadence", nil, nil, 0)

	// A rest row: the unsliced /said goes to that line alone.
	in2 := capInputs{Domains: domains, Seats: seats, Slices: append(append([]CapSlice{}, sl...), CapSlice{Seat: "8-2-comm-desk", Domain: "coordination", Rest: true, Source: "letter"})}
	c2 := buildCapabilities(in2, time.Unix(0, 0))
	for _, l := range c2.Lines {
		has := slices.ContainsFunc(l.Routes, func(r CapRoute) bool { return r.Path == "/api/v1/said" })
		if has != (l.Seat == "8-2-comm-desk") {
			t.Errorf("rest: %s has /said %v", l.Seat, has)
		}
	}
	// A slice naming a tool takes it by name, past its route's slice.
	in3 := capInputs{Domains: domains, Seats: seats, Slices: append(append([]CapSlice{}, sl...), CapSlice{Seat: "8-3-metrics", Domain: "foundation", Tools: []string{"get_cluster_nodes"}, Source: "letter"})}
	c3 := buildCapabilities(in3, time.Unix(0, 0))
	for _, l := range c3.Lines {
		has := slices.ContainsFunc(l.Tools, func(x CapTool) bool { return x.Name == "get_cluster_nodes" })
		if has != (l.Seat == "8-3-metrics") {
			t.Errorf("tools: %s has get_cluster_nodes %v", l.Seat, has)
		}
	}
	if a := by["0-2-catalog"].Actions; len(a) != 1 || a[0].ID != "scan_now" {
		t.Errorf("an action follows its route to the slice: %+v", a)
	}
	if len(by["0-2-catalog"].Slices) != 1 || by["0-2-catalog"].Slices[0].Source == "" || len(by["0-2-catalog"].Shared) != 0 {
		t.Errorf("a slice holder names its slice and shares nothing: %+v %+v", by["0-2-catalog"].Slices, by["0-2-catalog"].Shared)
	}
	if len(c.SliceProblems) != 3 || !strings.Contains(c.SliceProblems[0], "no building nowhere") ||
		!strings.Contains(c.SliceProblems[1], "names no building") || !strings.Contains(c.SliceProblems[2], "not an owner seat") {
		t.Errorf("slice problems: %q", c.SliceProblems)
	}
	if c.Totals.Routes != 8 || c.Totals.Tools != 4 {
		t.Errorf("totals count each domain once whatever the slices: %+v", c.Totals)
	}
}

// TestCapabilitiesQuietWrites: a write with no requests is quiet by design
// (cordon, rollback, reject), so only reads are flagged unused (Widget's
// structure check, 12-08).
func TestCapabilitiesQuietWrites(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"foundation","contracts":{"request_response":[
	  {"method":"GET","path":"/api/v1/a"},{"method":"POST","path":"/api/v1/b"},{"method":"GET","path":"/api/v1/c"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"}}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats, Calls: map[string]RouteCount{"/api/v1/c": {Total: 3}}}, time.Unix(0, 0))
	p := c.Lines[0].Probes
	if !slices.Equal(p.UnusedRoutes, []string{"GET /api/v1/a"}) || !slices.Equal(p.QuietWrites, []string{"POST /api/v1/b"}) || c.Lines[0].Counts.Flagged != 1 {
		t.Fatalf("unused %v quiet %v flagged %d", p.UnusedRoutes, p.QuietWrites, c.Lines[0].Counts.Flagged)
	}
	if c.Lines[0].Blocks != nil {
		t.Fatalf("blocks not kept read as null: %v", c.Lines[0].Blocks)
	}
	// A line's blocks are the registry's blocks with its seat as line.
	c = buildCapabilities(capInputs{Domains: domains, Seats: seats, Blocks: []UIBlock{{ID: "map-b", Line: "0-2-catalog"}, {ID: "map-a", Line: "0-2-catalog"}, {ID: "ci", Line: "8-5-ci-brief"}}}, time.Unix(0, 0))
	if l := c.Lines[0]; !slices.Equal(l.Blocks, []string{"map-a", "map-b"}) || l.Counts.Blocks != 2 {
		t.Fatalf("blocks: %v %d", l.Blocks, l.Counts.Blocks)
	}
}

// TestPrefixSpread: a prefix whose routes sit in two domains is listed, one
// domain's prefix is not.
func TestPrefixSpread(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
	  {"id":"foundation","contracts":{"request_response":[{"path":"/api/v1/agentrt/a"},{"path":"/api/v1/bus/x"},{"path":"/health"}]}},
	  {"id":"coordination","contracts":{"request_response":[{"path":"/api/v1/agentrt/b"},{"path":"/api/v1/agentrt/c"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	got := prefixSpread(domains)
	if len(got) != 1 || got[0].Prefix != "/api/v1/agentrt" || got[0].Domains["foundation"] != 1 || got[0].Domains["coordination"] != 2 {
		t.Fatalf("prefix spread: %+v", got)
	}
}

// TestDuplicateTools: a tool two contract rows name is listed with their
// domains, and a line holding it lists it once.
func TestDuplicateTools(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
	  {"id":"foundation","contracts":{"commands":[{"kind":"mcp_tool","name":"delete_pod"},{"kind":"mcp_tool","name":"delete_pod"},{"kind":"mcp_tool","name":"whoami"}]}},
	  {"id":"compute","contracts":{"commands":[{"kind":"mcp_tool","name":"whoami"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"}}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats}, time.Unix(0, 0))
	if !slices.Equal(c.DuplicateTools, []string{"delete_pod (foundation, foundation)", "whoami (foundation, compute)"}) {
		t.Fatalf("duplicates: %q", c.DuplicateTools)
	}
	if n := len(c.Lines[0].Tools); n != 2 {
		t.Fatalf("a line lists a doubled tool once: %+v", c.Lines[0].Tools)
	}
}

// TestCapabilitiesUncountedRoute: GET /metrics read 0 calls and was flagged
// unused while Prometheus scraped it (structure check, 12-08): the request
// counter does not record it, so its calls are not measured, with the reason.
func TestCapabilitiesUncountedRoute(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"foundation","contracts":{"request_response":[
	  {"method":"GET","path":"/metrics"},{"method":"GET","path":"/api/v1/a"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"}}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats, Calls: map[string]RouteCount{}}, time.Unix(0, 0))
	l := c.Lines[0]
	if !slices.Equal(l.Probes.UnusedRoutes, []string{"GET /api/v1/a"}) {
		t.Fatalf("unused %v", l.Probes.UnusedRoutes)
	}
	m := l.Routes[0]
	if m.Path != "/metrics" || m.CallsMeasured || m.Calls != nil || m.CallsWhy == "" {
		t.Fatalf("/metrics %+v", m)
	}
}

// TestCapabilitiesUnusedKept: lines kept quiet reads with a reason in their
// contract, yet capabilities flagged them every round (structure check,
// 12-08). A GET whose row says quiet_kept is listed with its reason, not
// flagged; one without stays flagged.
func TestCapabilitiesUnusedKept(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"foundation","contracts":{"request_response":[
	  {"method":"GET","path":"/api/v1/a"},{"method":"GET","path":"/api/v1/b","quiet_kept":"read on demand"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"}}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats, Calls: map[string]RouteCount{}}, time.Unix(0, 0))
	l := c.Lines[0]
	if !slices.Equal(l.Probes.UnusedRoutes, []string{"GET /api/v1/a"}) || l.Counts.Flagged != 1 {
		t.Fatalf("unused %v flagged %d", l.Probes.UnusedRoutes, l.Counts.Flagged)
	}
	if len(l.Probes.UnusedKept) != 1 || l.Probes.UnusedKept[0] != (CapRouteKept{Route: "GET /api/v1/b", Why: "read on demand"}) {
		t.Fatalf("kept %v", l.Probes.UnusedKept)
	}
}

// Test source: m_01M9BKQQGP (the SDK map block: per route, the blocks that
// read it; per line and in all, the contract GET routes no block reads, by
// scripts/ui-blocks/scan.py's route_key: query and trailing slash off, path
// parameters as *, liveness probes not owed). A domain two lines share counts
// once in the totals. Control: no registry kept leaves both null.
func TestCapabilitiesRouteBlocks(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[
 {"id":"foundation","contracts":{"request_response":[
   {"method":"GET","path":"/api/v1/catalog/status"},
   {"method":"GET","path":"/api/v1/catalog/domain/{id}/"},
   {"method":"GET","path":"/api/v1/catalog/quiet"},
   {"method":"GET","path":"/healthz"},
   {"method":"POST","path":"/api/v1/catalog/scan"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	seats := []Seat{
		{Seat: "0-2-catalog", Domain: "foundation", Kind: "owner"},
		{Seat: "11-station", Domain: "station", AlsoDomains: []string{"foundation"}, Kind: "owner"},
	}
	blocks := []UIBlock{
		{ID: "map-status", Reads: []string{"/api/v1/catalog/status?parts=domains", "/api/v1/catalog/domain/<id>"}},
		{ID: "map-lights", Reads: []string{"/api/v1/catalog/status"}},
	}
	c := buildCapabilities(capInputs{Domains: domains, Seats: seats, Blocks: blocks}, time.Unix(0, 0))
	l := c.Lines[0]
	got := map[string][]string{}
	for _, r := range l.Routes {
		got[r.Method+" "+r.Path] = r.Blocks
	}
	if !slices.Equal(got["GET /api/v1/catalog/status"], []string{"map-lights", "map-status"}) ||
		!slices.Equal(got["GET /api/v1/catalog/domain/{id}/"], []string{"map-status"}) ||
		got["GET /api/v1/catalog/quiet"] == nil || len(got["GET /api/v1/catalog/quiet"]) != 0 {
		t.Fatalf("route blocks: %+v", got)
	}
	// quiet only: the probe and the POST are not owed
	if n := l.Counts.GetRoutesNoBlock; n == nil || *n != 1 {
		t.Fatalf("line no-block: %v", n)
	}
	if n := c.Totals.GetRoutesNoBlock; n == nil || *n != 1 {
		t.Fatalf("totals count a shared domain once: %v", n)
	}

	// A route the registry says needs no block, with why, is not owed and says
	// why; one registered without a why still is (m_01M9H4B6TC).
	x := buildCapabilities(capInputs{Domains: domains, Seats: seats, Blocks: blocks, RoutesNoBlock: []UIRouteNoBlock{
		{Route: "/api/v1/catalog/quiet", Why: "nobody asked it yet"}, {Route: "/api/v1/catalog/status"}}}, time.Unix(0, 0))
	if n, m := x.Lines[0].Counts.GetRoutesNoBlock, x.Totals.GetRoutesNoBlock; *n != 0 || *m != 0 {
		t.Fatalf("excused route counted: line %d, totals %d", *n, *m)
	}
	for _, r := range x.Lines[0].Routes {
		if want := map[string]string{"/api/v1/catalog/quiet": "nobody asked it yet"}[r.Path]; r.NoBlockWhy != want {
			t.Fatalf("%s: why %q, want %q", r.Path, r.NoBlockWhy, want)
		}
	}
	y := buildCapabilities(capInputs{Domains: domains, Seats: seats, Blocks: blocks, RoutesNoBlock: []UIRouteNoBlock{{Route: "/api/v1/catalog/quiet"}}}, time.Unix(0, 0))
	if n := y.Totals.GetRoutesNoBlock; *n != 1 {
		t.Fatalf("a route registered without a why is still owed: %d", *n)
	}

	n := buildCapabilities(capInputs{Domains: domains, Seats: seats}, time.Unix(0, 0))
	if n.Lines[0].Routes[0].Blocks != nil || n.Lines[0].Counts.GetRoutesNoBlock != nil || n.Totals.GetRoutesNoBlock != nil {
		t.Fatalf("no registry is unknown, not 0: %+v", n.Lines[0])
	}
}

// A contract row ending in /* (a proxy mount) names every path under it: a
// tool calling one is on the map; a path outside it is not (PROD 12-08,
// market_data_doctor read off the map).
func TestAContractWildcardCoversThePathsUnderIt(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"payload","contracts":{
	 "request_response":[{"method":"GET","path":"/api/v1/plugins/md/api/*"}],
	 "commands":[{"kind":"mcp_tool","name":"md_doctor"},{"kind":"mcp_tool","name":"md_other"}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	tools := capToolsDoc{Tools: []capToolEntry{
		{Name: "md_doctor", Route: "GET /api/v1/plugins/md/api/market/doctor"},
		{Name: "md_other", Route: "GET /api/v1/plugins/md/apix"},
	}}
	c := buildCapabilities(capInputs{Domains: domains, Seats: []Seat{{Seat: "7", Domain: "payload", Kind: "owner"}}, Tools: &tools,
		Live: map[string]string{"md_doctor": "p", "md_other": "p"}}, time.Unix(0, 0))
	if !slices.Equal(c.OffMap.Routes.Names, []string{"/api/v1/plugins/md/apix"}) {
		t.Fatalf("off-map routes: %+v", c.OffMap.Routes.Names)
	}
}

// m_01M9E3ED6T: a seat no session sits reads as kept by its liaison's seat.
func TestKeptByIsTheLiaisonsOwnSeat(t *testing.T) {
	seats := []Seat{
		{Seat: "7-payload", Thread: "thread:a", Via: "liaison", Kind: "owner"},
		{Seat: "visit", Thread: "thread:a", Kind: "temporary"},
		{Seat: "0-foundation", Thread: "thread:a", Kind: "owner"},
		{Seat: "2-lineage", Thread: "thread:b", Via: "liaison", Kind: "owner"},
	}
	for i, want := range []string{"0-foundation", "", "", ""} {
		if got := keptBy(seats[i], seats); got != want {
			t.Errorf("%s: %q, want %q", seats[i].Seat, got, want)
		}
	}
}

// m_01M9JXVDMJ: what a contract row says it means and its category are served
// as written, and left out of a row that says none; so are a route's counts,
// gives and example (m_01M9MPDNRQ).
func TestCapabilitiesServeMeansAndCategory(t *testing.T) {
	var domains []capDomain
	if err := json.Unmarshal([]byte(`[{"id":"verification","contracts":{
	  "request_response":[{"method":"GET","path":"/api/v1/a","means":"Whether main is green.","category":"Verdicts","counts":"Runs on main.","gives":"green, at","example":"green: true","takes":[{"name":"repo","must":true,"about":"a repository"}]},{"method":"GET","path":"/api/v1/b"},{"method":"GET","path":"/api/v1/c","takes":[]}],
	  "commands":[{"kind":"mcp_tool","name":"get_a","category":"Verdicts","counts":"Runs.","gives":"green","example":"green: true"},{"kind":"mcp_tool","name":"get_b","takes":"a sentence is not read"},{"kind":"mcp_tool","name":"get_c","takes":[{"name":"q","must":true}]}],
	  "events":[{"type":"ci.a","means":"A run ended.","category":"Runs"},{"type":"ci.b"}],
	  "event_streams":[{"type":"ci.c","guarantee":"ordered","means":"Main turned."}]}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	c := buildCapabilities(capInputs{Domains: domains, Seats: []Seat{{Seat: "ci", Domain: "verification", Kind: "owner"}}}, time.Unix(0, 0))
	l := c.Lines[0]
	if len(l.Routes) != 3 || len(l.Tools) != 3 || len(l.Events) != 3 {
		t.Fatalf("%+v", l)
	}
	// m_01M9JXZZM0: an event stream is an event too, and says it is a stream.
	if l.Events[0].Stream || l.Events[1].Stream || !l.Events[2].Stream || l.Counts.Events != 3 || c.Totals.Events != 3 {
		t.Errorf("events %+v, count %d, total %d", l.Events, l.Counts.Events, c.Totals.Events)
	}
	for _, tc := range []struct {
		row  any
		want map[string]any
	}{
		{l.Routes[0], map[string]any{"means": "Whether main is green.", "category": "Verdicts", "counts": "Runs on main.", "gives": "green, at", "example": "green: true", "takes": []any{map[string]any{"name": "repo", "must": true, "about": "a repository"}}}},
		{l.Routes[1], map[string]any{}},
		{l.Routes[2], map[string]any{"takes": []any{}}},
		{l.Tools[0], map[string]any{"category": "Verdicts", "counts": "Runs.", "gives": "green", "example": "green: true"}},
		{l.Tools[1], map[string]any{}},
		{l.Tools[2], map[string]any{"takes": []any{map[string]any{"name": "q", "must": true}}}},
		{l.Events[0], map[string]any{"means": "A run ended.", "category": "Runs"}},
		{l.Events[1], map[string]any{}},
		{l.Events[2], map[string]any{"means": "Main turned."}},
	} {
		raw, _ := json.Marshal(tc.row)
		var got map[string]any
		_ = json.Unmarshal(raw, &got)
		for _, k := range []string{"means", "category", "counts", "gives", "example", "takes"} {
			if fmt.Sprint(got[k]) != fmt.Sprint(tc.want[k]) {
				t.Errorf("%s of %s: want %v", k, raw, tc.want[k])
			}
		}
	}
}
