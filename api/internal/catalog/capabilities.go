package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"
)

// GET /catalog/capabilities: what each line offers, by the domains its seat
// sits (the roster's domain and also_domains, owner seats only), read from
// those domains' contracts: routes with their calls, MCP tools with the
// servers that serve them, actions with their tier, events, storage. Probes
// mark, never block (LAW-17 six): a route nobody called in the window, and the
// MCP naming findings as main's tools.json carries them (its naming section,
// judged by mcp/platform/naming.json: the MCP line's rules, copied here, not
// judged again). Off the map: live tools and tool routes no contract names,
// and the files the scan could not place. A view draws it and counts nothing
// (widget contract 5, ZONE-2): the counts and totals are here.
// Computed with the status each round and kept; the route serves the kept
// document (no cluster or Prometheus read on a request, incident #63).

const keptCapabilities = "capabilities"

// CapabilitiesWindow is the window the routes' calls are counted over.
const CapabilitiesWindow = 24 * time.Hour

// capabilitiesRules say how each probe and count is judged.
var capabilitiesRules = CapRules{
	UnusedRoute: "a contract route with 0 requests in the window (http_requests_total by chi pattern, every method); only when the requests were read",
	Naming:      "mcp/platform/naming.json (tools.json naming section): its findings as written, each on the line whose domains' contracts name the tool",
	Calls:       "requests to the route's path over the window, every method together; calls_measured false with the reason when not read, never 0 by default (LAW-8)",
	Lines:       "a line is an owner seat of the roster; its domains are its domain and also_domains; shared names the other owner seats sitting the same domain",
	Totals:      "over the lines' domains, each domain once however many lines sit it; flagged counts each unused route and each MCP finding once",
}

// Capabilities is GET /catalog/capabilities.
type Capabilities struct {
	Version          int       `json:"version"`
	At               time.Time `json:"at"`
	Commit           string    `json:"commit,omitempty"`
	Measured         bool      `json:"measured"`
	Note             string    `json:"note,omitempty"`
	CallsWindowHours int       `json:"calls_window_hours"`
	// CallsMeasured is false when the routes' requests were not read;
	// CallsUnmeasured says why.
	CallsMeasured      bool      `json:"calls_measured"`
	CallsUnmeasured    string    `json:"calls_unmeasured,omitempty"`
	Rules              CapRules  `json:"rules"`
	Totals             CapTotals `json:"totals"`
	Lines              []CapLine `json:"lines"`
	DomainsWithoutLine []string  `json:"domains_without_line"`
	// NamingMeasured is false when no tools.json naming section was kept;
	// NamingOutside is its outside list as written (servers not judged).
	NamingMeasured bool         `json:"naming_measured"`
	NamingOutside  []CapOutside `json:"naming_outside"`
	// MCPUnplaced is the naming findings on tools no line carries (in no
	// contract, or in the contract of a domain no line sits), as written;
	// nil (null) when no naming section was kept.
	MCPUnplaced *CapUnplaced `json:"mcp_unplaced"`
	OffMap      CapOffMap    `json:"off_map"`
}

type CapRules struct {
	UnusedRoute string `json:"unused_route"`
	Naming      string `json:"naming"`
	Calls       string `json:"calls"`
	Lines       string `json:"lines"`
	Totals      string `json:"totals"`
}

// CapTotals sums the lines, each domain once.
type CapTotals struct {
	Lines   int `json:"lines"`
	Routes  int `json:"routes"`
	Tools   int `json:"tools"`
	Actions int `json:"actions"`
	Events  int `json:"events"`
	Storage int `json:"storage"`
	Flagged int `json:"flagged"`
}

// CapLine is one line: an owner seat and what its domains open.
type CapLine struct {
	Seat    string              `json:"seat"`
	Title   string              `json:"title,omitempty"`
	Domains []string            `json:"domains"`
	Shared  map[string][]string `json:"shared"`
	Routes  []CapRoute          `json:"routes"`
	Tools   []CapTool           `json:"tools"`
	Actions []CapAction         `json:"actions"`
	Events  []CapEvent          `json:"events"`
	Storage []CapStorage        `json:"storage"`
	Counts  CapCounts           `json:"counts"`
	Probes  CapProbes           `json:"probes"`
}

type CapRoute struct {
	Domain        string   `json:"domain"`
	Method        string   `json:"method"`
	Path          string   `json:"path"`
	Handler       string   `json:"handler,omitempty"`
	Consumers     []string `json:"consumers"`
	Calls         *int     `json:"calls"`
	CallsMeasured bool     `json:"calls_measured"`
}

type CapTool struct {
	Domain  string   `json:"domain"`
	Name    string   `json:"name"`
	Servers []string `json:"servers"`
	Routes  []string `json:"routes"`
	// Live is false when no MCP server registers the tool at the scanned commit.
	Live bool `json:"live"`
}

type CapAction struct {
	Domain string `json:"domain"`
	ID     string `json:"id"`
	Tier   string `json:"tier"`
	Route  string `json:"route,omitempty"`
}

type CapEvent struct {
	Domain    string   `json:"domain"`
	Type      string   `json:"type"`
	Guarantee string   `json:"guarantee,omitempty"`
	Consumers []string `json:"consumers"`
}

type CapStorage struct {
	Domain string `json:"domain"`
	Table  string `json:"table"`
	Owner  string `json:"owner,omitempty"`
}

// CapCounts is one line's: flagged is its unused routes and MCP findings,
// tiers its actions by tier ({"B":3,"D":1}).
type CapCounts struct {
	Routes  int            `json:"routes"`
	Tools   int            `json:"tools"`
	Actions int            `json:"actions"`
	Events  int            `json:"events"`
	Storage int            `json:"storage"`
	Flagged int            `json:"flagged"`
	Tiers   map[string]int `json:"tiers"`
}

type CapProbes struct {
	// UnusedRoutes is nil (null) when the calls were not read: unknown, not none.
	UnusedRoutes []string `json:"unused_routes"`
	// MCP is the naming findings on this line's tools; nil (null) when no
	// naming section was kept.
	MCP []CapFinding `json:"mcp"`
}

// CapFinding is one finding of tools.json's naming section, as written.
type CapFinding struct {
	Probe   string   `json:"probe"`
	Tool    string   `json:"tool"`
	Why     string   `json:"why"`
	Kind    string   `json:"kind,omitempty"`
	Servers []string `json:"servers,omitempty"`
}

// CapUnplaced is the findings no line shows.
type CapUnplaced struct {
	Count    int          `json:"count"`
	Findings []CapFinding `json:"findings"`
}

// CapOutside is a server the naming rules do not judge, as written.
type CapOutside struct {
	Server string `json:"server"`
	Why    string `json:"why"`
}

type CapOffMap struct {
	Tools CapNames `json:"tools"`
	// ToolEntries is each off-map tool with where it would belong: the
	// domains whose request_response names the route it calls (none when its
	// route is in no contract or it has none), and its naming findings. The
	// domain claims it in its own contract; the map does not write it there.
	ToolEntries []CapOffTool `json:"tool_entries"`
	Routes      CapNames     `json:"routes"`
	Files       CapCount     `json:"files"`
}

type CapOffTool struct {
	Name             string       `json:"name"`
	Server           string       `json:"server"`
	Route            string       `json:"route,omitempty"`
	SuggestedDomains []string     `json:"suggested_domains"`
	Findings         []CapFinding `json:"findings"`
}

type CapNames struct {
	Measured bool     `json:"measured"`
	Count    int      `json:"count"`
	Names    []string `json:"names"`
	Note     string   `json:"note,omitempty"`
}

type CapCount struct {
	Measured bool   `json:"measured"`
	Count    int    `json:"count"`
	Note     string `json:"note,omitempty"`
}

// capDomain is the contract fields this read needs.
type capDomain struct {
	ID        string `json:"id"`
	Contracts struct {
		RequestResponse []struct {
			Method    string   `json:"method"`
			Path      string   `json:"path"`
			Handler   string   `json:"handler"`
			Consumers []string `json:"consumers"`
		} `json:"request_response"`
		Commands []struct {
			Kind   string   `json:"kind"`
			Name   string   `json:"name"`
			ID     string   `json:"id"`
			Tier   string   `json:"tier"`
			Route  string   `json:"route"`
			Routes []string `json:"routes"`
		} `json:"commands"`
		Events []struct {
			Type      string   `json:"type"`
			Guarantee string   `json:"guarantee"`
			Consumers []string `json:"consumers"`
		} `json:"events"`
		SharedStorage []struct {
			Table string `json:"table"`
			Owner string `json:"owner"`
		} `json:"shared_storage"`
	} `json:"contracts"`
}

// capToolsDoc is the parts of main's api/internal/mcp/tools.json (written by
// the MCP's gen:tools) this read takes: servers, tool routes, naming.
type capToolsDoc struct {
	Servers []struct {
		Name  string   `json:"name"`
		Tools []string `json:"tools"`
	} `json:"servers"`
	Tools []struct {
		Name  string `json:"name"`
		Route string `json:"route"`
	} `json:"tools"`
	Naming *struct {
		Findings []CapFinding `json:"findings"`
		Outside  []CapOutside `json:"outside"`
	} `json:"naming"`
}

// capInputs is what one computation reads; each nil or false is unmeasured.
type capInputs struct {
	Domains []capDomain
	Seats   []Seat
	// Live is the tools the MCP servers register (name -> server dir); nil: not kept.
	Live map[string]string
	// Tools is main's tools.json; nil: not kept.
	Tools *capToolsDoc
	// Calls by route path; CallsWhy is why they are missing when nil.
	Calls    map[string]RouteCount
	CallsWhy string
	// OffFiles is the files the scan could not place, summed over the
	// measured repositories; OffFilesOK false when none was measured.
	OffFiles   int
	OffFilesOK bool
}

func buildCapabilities(in capInputs, now time.Time) Capabilities {
	c := Capabilities{Version: Version, At: now, Measured: len(in.Domains) > 0, CallsWindowHours: int(CapabilitiesWindow / time.Hour),
		CallsMeasured: in.Calls != nil, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{}, NamingOutside: []CapOutside{}}
	if in.Calls == nil {
		c.CallsUnmeasured = in.CallsWhy
		if c.CallsUnmeasured == "" {
			c.CallsUnmeasured = "the request readings are not reachable from this platform"
		}
	}
	byID := map[string]capDomain{}
	for _, d := range in.Domains {
		byID[d.ID] = d
	}

	// tools.json: servers per tool, tool routes, naming findings by tool.
	servers := map[string][]string{}
	toolRoutes := map[string]bool{}
	routeOf := map[string]string{} // tool -> route path
	findings := map[string][]CapFinding{}
	if in.Tools != nil {
		for _, s := range in.Tools.Servers {
			for _, t := range s.Tools {
				servers[t] = append(servers[t], s.Name)
			}
		}
		for _, t := range in.Tools.Tools {
			if t.Route != "" {
				toolRoutes[routePath(t.Route)] = true
				routeOf[t.Name] = routePath(t.Route)
			}
		}
		if in.Tools.Naming != nil {
			c.NamingMeasured = true
			for _, f := range in.Tools.Naming.Findings {
				findings[f.Tool] = append(findings[f.Tool], f)
			}
			if in.Tools.Naming.Outside != nil {
				c.NamingOutside = in.Tools.Naming.Outside
			}
		}
	}
	for t := range servers {
		sort.Strings(servers[t])
	}

	// Lines: owner seats with a domain.
	sitting := map[string][]string{} // domain -> seats
	type line struct {
		seat    Seat
		domains []string
	}
	var lines []line
	for _, st := range in.Seats {
		if st.Kind != "owner" || st.Domain == "" {
			continue
		}
		ds := []string{st.Domain}
		for _, d := range st.AlsoDomains {
			if d != "" && d != st.Domain {
				ds = append(ds, d)
			}
		}
		lines = append(lines, line{st, ds})
		for _, d := range ds {
			sitting[d] = append(sitting[d], st.Seat)
		}
	}
	for _, d := range in.Domains {
		if len(sitting[d.ID]) == 0 {
			c.DomainsWithoutLine = append(c.DomainsWithoutLine, d.ID)
		}
	}
	sort.Strings(c.DomainsWithoutLine)

	contractTools := map[string]bool{}
	contractPaths := map[string]bool{}
	pathDomains := map[string][]string{}
	for _, d := range in.Domains {
		for _, r := range d.Contracts.RequestResponse {
			contractPaths[r.Path] = true
			if ds := pathDomains[r.Path]; len(ds) == 0 || ds[len(ds)-1] != d.ID {
				pathDomains[r.Path] = append(ds, d.ID)
			}
		}
		for _, cmd := range d.Contracts.Commands {
			if cmd.Kind == "mcp_tool" && cmd.Name != "" {
				contractTools[cmd.Name] = true
			}
		}
	}

	counted := map[string]bool{} // domains already in the totals
	flagged := map[string]bool{} // unused routes and findings already in the totals
	for _, l := range lines {
		cl := CapLine{Seat: l.seat.Seat, Title: l.seat.Title, Domains: l.domains, Shared: map[string][]string{},
			Routes: []CapRoute{}, Tools: []CapTool{}, Actions: []CapAction{}, Events: []CapEvent{}, Storage: []CapStorage{}}
		cl.Counts.Tiers = map[string]int{}
		if c.CallsMeasured {
			cl.Probes.UnusedRoutes = []string{}
		}
		if c.NamingMeasured {
			cl.Probes.MCP = []CapFinding{}
		}
		for _, dID := range l.domains {
			var others []string
			for _, s := range sitting[dID] {
				if s != l.seat.Seat {
					others = append(others, s)
				}
			}
			if len(others) > 0 {
				sort.Strings(others)
				cl.Shared[dID] = others
			}
			d, ok := byID[dID]
			if !ok {
				continue
			}
			first := !counted[dID]
			counted[dID] = true
			for _, r := range d.Contracts.RequestResponse {
				cr := CapRoute{Domain: dID, Method: r.Method, Path: r.Path, Handler: r.Handler, Consumers: nonNil(r.Consumers), CallsMeasured: c.CallsMeasured}
				if c.CallsMeasured {
					n := int(in.Calls[r.Path].Total)
					cr.Calls = &n
					if n == 0 {
						key := r.Method + " " + r.Path
						cl.Probes.UnusedRoutes = append(cl.Probes.UnusedRoutes, key)
						flagged["route "+dID+" "+key] = true
					}
				}
				cl.Routes = append(cl.Routes, cr)
			}
			for _, cmd := range d.Contracts.Commands {
				switch cmd.Kind {
				case "mcp_tool":
					if cmd.Name == "" {
						continue
					}
					_, live := in.Live[cmd.Name]
					cl.Tools = append(cl.Tools, CapTool{Domain: dID, Name: cmd.Name, Servers: nonNil(servers[cmd.Name]), Routes: nonNil(cmd.Routes), Live: live})
					for _, f := range findings[cmd.Name] {
						cl.Probes.MCP = append(cl.Probes.MCP, f)
						flagged["mcp "+f.Probe+" "+f.Tool+" "+f.Kind] = true
					}
				case "action":
					id := cmd.ID
					if id == "" {
						id = cmd.Name
					}
					cl.Actions = append(cl.Actions, CapAction{Domain: dID, ID: id, Tier: cmd.Tier, Route: cmd.Route})
					cl.Counts.Tiers[cmd.Tier]++
				}
			}
			for _, e := range d.Contracts.Events {
				cl.Events = append(cl.Events, CapEvent{Domain: dID, Type: e.Type, Guarantee: e.Guarantee, Consumers: nonNil(e.Consumers)})
			}
			for _, s := range d.Contracts.SharedStorage {
				cl.Storage = append(cl.Storage, CapStorage{Domain: dID, Table: s.Table, Owner: s.Owner})
			}
			if first {
				c.Totals.Routes += len(d.Contracts.RequestResponse)
				c.Totals.Events += len(d.Contracts.Events)
				c.Totals.Storage += len(d.Contracts.SharedStorage)
				for _, cmd := range d.Contracts.Commands {
					switch {
					case cmd.Kind == "mcp_tool" && cmd.Name != "":
						c.Totals.Tools++
					case cmd.Kind == "action":
						c.Totals.Actions++
					}
				}
			}
		}
		cl.Counts.Routes, cl.Counts.Tools, cl.Counts.Actions = len(cl.Routes), len(cl.Tools), len(cl.Actions)
		cl.Counts.Events, cl.Counts.Storage = len(cl.Events), len(cl.Storage)
		cl.Counts.Flagged = len(cl.Probes.UnusedRoutes) + len(cl.Probes.MCP)
		c.Lines = append(c.Lines, cl)
	}
	sort.Slice(c.Lines, func(i, j int) bool { return c.Lines[i].Seat < c.Lines[j].Seat })
	c.Totals.Lines = len(c.Lines)
	c.Totals.Flagged = len(flagged)
	if c.NamingMeasured {
		onLine := map[string]bool{}
		for _, l := range c.Lines {
			for _, t := range l.Tools {
				onLine[t.Name] = true
			}
		}
		u := &CapUnplaced{Findings: []CapFinding{}}
		for _, f := range in.Tools.Naming.Findings {
			if !onLine[f.Tool] {
				u.Findings = append(u.Findings, f)
			}
		}
		u.Count = len(u.Findings)
		c.MCPUnplaced = u
	}

	// Off the map.
	c.OffMap.Tools = CapNames{Names: []string{}}
	c.OffMap.ToolEntries = []CapOffTool{}
	if in.Live != nil {
		c.OffMap.Tools.Measured = true
		for name := range in.Live {
			if !contractTools[name] {
				c.OffMap.Tools.Names = append(c.OffMap.Tools.Names, name)
			}
		}
		sort.Strings(c.OffMap.Tools.Names)
		c.OffMap.Tools.Count = len(c.OffMap.Tools.Names)
		for _, name := range c.OffMap.Tools.Names {
			e := CapOffTool{Name: name, Server: in.Live[name], Route: routeOf[name], SuggestedDomains: []string{}, Findings: []CapFinding{}}
			if e.Route != "" {
				e.SuggestedDomains = append(e.SuggestedDomains, pathDomains[e.Route]...)
			}
			e.Findings = append(e.Findings, findings[name]...)
			c.OffMap.ToolEntries = append(c.OffMap.ToolEntries, e)
		}
	} else {
		c.OffMap.Tools.Note = "no scan has kept the MCP servers' tools yet"
	}
	c.OffMap.Routes = CapNames{Names: []string{}}
	if in.Tools != nil {
		c.OffMap.Routes.Measured = true
		for p := range toolRoutes {
			if !contractPaths[p] {
				c.OffMap.Routes.Names = append(c.OffMap.Routes.Names, p)
			}
		}
		sort.Strings(c.OffMap.Routes.Names)
		c.OffMap.Routes.Count = len(c.OffMap.Routes.Names)
		c.OffMap.Routes.Note = "the routes the MCP tools call (tools.json) that no domain's request_response names"
	} else {
		c.OffMap.Routes.Note = "no scan has kept main's tools.json yet"
	}
	c.OffMap.Files = CapCount{Measured: in.OffFilesOK, Count: in.OffFiles, Note: "files the scan could not place, summed over the measured repositories (status.inventory off_map)"}
	if !in.OffFilesOK {
		c.OffMap.Files.Note = "no repository's scan is measured yet"
	}
	if !c.Measured {
		c.Note = "no scanned table names its domains yet"
	}
	return c
}

// routePath is a tool route's path: a method, a query and a trailing space
// left off ("GET /api/v1/x?y=1" -> "/api/v1/x").
func routePath(r string) string {
	if i := strings.IndexByte(r, ' '); i >= 0 {
		r = r[i+1:]
	}
	if i := strings.IndexByte(r, '?'); i >= 0 {
		r = r[:i]
	}
	return r
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

const keptMCPToolsJSON = "mcp-tools-json"

// mcpToolsJSONPath is the tools document the platform MCP writes from its
// registrations (npm run gen:tools), as main holds it.
const mcpToolsJSONPath = "api/internal/mcp/tools.json"

// keepMCPToolsJSON keeps main's tools.json for the capabilities.
func (s *Scanner) keepMCPToolsJSON(t Tree) {
	raw, ok, err := t.Read(mcpToolsJSONPath)
	if err != nil || !ok || len(raw) == 0 {
		return
	}
	if err := s.kept().Write(keptMCPToolsJSON, raw); err != nil {
		slog.Warn("catalog: keep mcp tools.json", "err", err)
	}
}

// keepCapabilities computes the capabilities from the kept table, roster and
// tools, the status's inventory and in's requests, and keeps them.
func (s *Scanner) keepCapabilities(ctx context.Context, in StatusInputs, inventory []RepoCount) {
	k, ok := s.keptSections()
	if !ok {
		return
	}
	var ci capInputs
	if json.Unmarshal(k.Domains, &ci.Domains) != nil || len(ci.Domains) == 0 {
		return
	}
	ci.Seats = s.seatsDoc().Seats
	if live, ok := s.liveMCPTools(); ok {
		ci.Live = live
	}
	if raw, err := s.kept().Read(keptMCPToolsJSON); err == nil && raw != nil {
		var doc capToolsDoc
		if err := json.Unmarshal(raw, &doc); err == nil {
			ci.Tools = &doc
		} else {
			slog.Warn("catalog: capabilities: the kept tools.json does not read", "err", err)
		}
	}
	var paths []string
	for _, d := range ci.Domains {
		for _, r := range d.Contracts.RequestResponse {
			paths = append(paths, r.Path)
		}
	}
	switch {
	case in.Requests == nil:
		ci.CallsWhy = "the request readings are not reachable from this platform"
	case len(paths) == 0:
		ci.Calls = map[string]RouteCount{}
	default:
		counts, err := in.Requests(ctx, paths, CapabilitiesWindow)
		if err != nil {
			ci.CallsWhy = "the request readings could not be read: " + err.Error()
		} else {
			ci.Calls = counts
			if ci.Calls == nil {
				ci.Calls = map[string]RouteCount{}
			}
		}
	}
	for _, r := range inventory {
		if r.Measured {
			ci.OffFiles += r.OffMap
			ci.OffFilesOK = true
		}
	}
	c := buildCapabilities(ci, s.now())
	c.Commit = k.Commit
	raw, err := json.Marshal(c)
	if err != nil {
		return
	}
	if err := s.kept().Write(keptCapabilities, raw); err != nil {
		slog.Warn("catalog: keep capabilities", "err", err)
	}
}

// CapabilitiesRoute is GET /catalog/capabilities[?line=<seat>]: the kept
// capabilities; with line, that line alone (totals and off_map stay whole:
// they belong to no one line).
type CapabilitiesRoute struct{ Scanner *Scanner }

func (rt CapabilitiesRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, err := rt.Scanner.kept().Read(keptCapabilities)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if raw == nil {
		writeJSON(w, http.StatusOK, Capabilities{Version: Version, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{}, NamingOutside: []CapOutside{},
			CallsWindowHours: int(CapabilitiesWindow / time.Hour), Note: "not computed yet: the first scan round computes it"})
		return
	}
	line := r.URL.Query().Get("line")
	if line == "" {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(raw)
		return
	}
	var c Capabilities
	if err := json.Unmarshal(raw, &c); err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "kept capabilities unreadable: " + err.Error()})
		return
	}
	var keep []CapLine
	for _, l := range c.Lines {
		if l.Seat == line {
			keep = append(keep, l)
		}
	}
	if len(keep) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": fmt.Sprintf("no owner seat %q in the roster", line)})
		return
	}
	c.Lines = keep
	writeJSON(w, http.StatusOK, c)
}
