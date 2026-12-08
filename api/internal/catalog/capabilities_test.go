package catalog

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// 2026-12-08, the map seat (SDK · Widget's ask for the lines' capabilities
// view, spec capabilities-read-spec.md): a line is an owner seat with its
// domain and also_domains; a domain two seats sit is shared; routes carry
// their calls and a 0 is an unused route; a contract tool takes its servers,
// naming and redundancy from the MCP overview; get_/list_ of one noun is
// marked; live tools and tool routes no contract names are off the map. The
// control: requests not read leave calls null and unused_routes null (unknown),
// never 0 by default (LAW-8).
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
	ov := &CapOverview{
		Servers: map[string][]string{
			"get_question": {"bifrost-platform", "bifrost-a", "bifrost-b"}, "list_questions": {"bifrost-platform"},
			"bus_states": {"bifrost-platform"}, "get_hidden": {"bifrost-platform"}},
		Routes:    map[string]string{"get_hidden": "GET /api/v1/hidden?x=1", "get_question": "/api/v1/catalog/status"},
		Naming:    []CapNaming{{Tool: "bus_states", Why: "does not start with a verb (bus)"}},
		Redundant: []CapRedundant{{Tool: "get_question", Servers: []string{"bifrost-a", "bifrost-b", "bifrost-platform"}}},
	}
	seats := []Seat{
		{Seat: "0-2-catalog", Title: "Base · Map", Domain: "foundation", Kind: "owner"},
		{Seat: "11-station", Domain: "station", AlsoDomains: []string{"foundation"}, Kind: "owner"},
		{Seat: "visit-1", Domain: "foundation", Kind: "temporary"},
	}
	in := capInputs{Domains: domains, Seats: seats, Overview: ov,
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
	if m.Counts != (CapCounts{Routes: 2, Tools: 2, Actions: 1, Events: 1, Storage: 1}) {
		t.Fatalf("counts: %+v", m.Counts)
	}
	if m.Routes[0].Calls == nil || *m.Routes[0].Calls != 12 || len(m.Probes.UnusedRoutes) != 1 || m.Probes.UnusedRoutes[0] != "GET /api/v1/catalog/quiet" {
		t.Fatalf("calls and unused: %+v %+v", m.Routes, m.Probes.UnusedRoutes)
	}
	if m.Tools[0].Name != "get_question" || len(m.Tools[0].Servers) != 3 || !m.Tools[0].Live || m.Tools[1].Live {
		t.Fatalf("tools: %+v", m.Tools)
	}
	if len(m.Probes.Naming) != 1 || len(m.Probes.Duplicate) != 1 || len(m.Probes.GetList) != 1 || m.Probes.GetList[0].Noun != "question" {
		t.Fatalf("probes: %+v", m.Probes)
	}
	st := c.Lines[1]
	if len(st.Domains) != 2 || st.Counts.Tools != 3 || len(st.Probes.GetList) != 1 {
		t.Fatalf("station spans its also_domains: %+v", st)
	}
	if len(c.DomainsWithoutLine) != 1 || c.DomainsWithoutLine[0] != "owner" {
		t.Fatalf("domains without line: %+v", c.DomainsWithoutLine)
	}
	if c.OffMap.Tools.Count != 1 || c.OffMap.Tools.Names[0] != "get_hidden" || c.OffMap.Routes.Count != 1 || c.OffMap.Routes.Names[0] != "/api/v1/hidden" || c.OffMap.Files.Count != 3 {
		t.Fatalf("off map: %+v", c.OffMap)
	}

	// control: calls not read are unknown, not 0
	in.Calls, in.CallsWhy = nil, "prometheus down"
	u := buildCapabilities(in, time.Unix(0, 0))
	raw, _ := json.Marshal(u.Lines[0])
	if u.CallsMeasured || u.CallsUnmeasured != "prometheus down" || u.Lines[0].Routes[0].Calls != nil || !strings.Contains(string(raw), `"unused_routes":null`) {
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
