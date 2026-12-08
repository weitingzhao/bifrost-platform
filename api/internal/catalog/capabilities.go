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
// servers that serve them, actions with their tier, events, storage. Four
// probes mark, never block (LAW-17 six): a route nobody called in the window,
// a tool name off the naming rule, a tool served by two focus slices, a noun
// both get_ and list_ name. Off the map: live tools and tool routes no
// contract names, and the files the scan could not place. A view draws it and
// counts nothing (widget contract 5, ZONE-2): the numbers are here.
// Computed with the status each round and kept; the route serves the kept
// document (no cluster or Prometheus read on a request, incident #63).

const keptCapabilities = "capabilities"

// CapabilitiesWindow is the window the routes' calls are counted over.
const CapabilitiesWindow = 24 * time.Hour

// capabilitiesRules say how each probe and count is judged.
var capabilitiesRules = CapRules{
	UnusedRoute: "a contract route with 0 requests in the window (http_requests_total by chi pattern, every method); only when the requests were read",
	Naming:      "the MCP overview's naming rule: tool names lower_snake_case and verb first (mcp.BuildOverview naming.nonconforming_tools)",
	Redundancy:  "the MCP overview's redundancy: the same tool in two or more focus slices or bridges; the full server plus its own slice is by design (mcp.BuildOverview redundancy)",
	GetList:     "one noun named by both a get_ and a list_ tool (get_question and list_questions): the noun is the name after the verb, a trailing s dropped; marked on each line that owns one of them",
	Calls:       "requests to the route's path over the window, every method together; calls_measured false with the reason when not read, never 0 by default (LAW-8)",
	Lines:       "a line is an owner seat of the roster; its domains are its domain and also_domains; shared names the other owner seats sitting the same domain",
}

// Capabilities is GET /catalog/capabilities.
type Capabilities struct {
	Version          int       `json:"version"`
	At               time.Time `json:"at"`
	Commit           string    `json:"commit,omitempty"`
	Measured         bool      `json:"measured"`
	Note             string    `json:"note,omitempty"`
	CallsWindowHours int       `json:"calls_window_hours"`
	// CallsMeasured is false when the routes' requests were not read; Why says why.
	CallsMeasured      bool      `json:"calls_measured"`
	CallsUnmeasured    string    `json:"calls_unmeasured,omitempty"`
	Rules              CapRules  `json:"rules"`
	Lines              []CapLine `json:"lines"`
	DomainsWithoutLine []string  `json:"domains_without_line"`
	OffMap             CapOffMap `json:"off_map"`
}

type CapRules struct {
	UnusedRoute string `json:"unused_route"`
	Naming      string `json:"naming"`
	Redundancy  string `json:"redundancy"`
	GetList     string `json:"get_list"`
	Calls       string `json:"calls"`
	Lines       string `json:"lines"`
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

type CapCounts struct {
	Routes  int `json:"routes"`
	Tools   int `json:"tools"`
	Actions int `json:"actions"`
	Events  int `json:"events"`
	Storage int `json:"storage"`
}

type CapProbes struct {
	// UnusedRoutes is nil (null) when the calls were not read: unknown, not none.
	UnusedRoutes []string       `json:"unused_routes"`
	Naming       []CapNaming    `json:"naming"`
	Duplicate    []CapRedundant `json:"duplicate"`
	GetList      []CapGetList   `json:"get_list"`
}

// CapOverview is what this read takes from the MCP overview (mcp.BuildOverview
// of main's tools.json): the server lends it through StatusInputs.MCPOverview,
// so foundation declares the shape and imports no domain above it.
type CapOverview struct {
	// Servers is each tool's servers; Routes each tool's route as written.
	Servers   map[string][]string
	Routes    map[string]string
	Naming    []CapNaming
	Redundant []CapRedundant
}

type CapNaming struct {
	Tool string `json:"tool"`
	Why  string `json:"why"`
}

type CapRedundant struct {
	Tool    string   `json:"tool"`
	Servers []string `json:"servers"`
}

type CapGetList struct {
	Noun  string   `json:"noun"`
	Tools []string `json:"tools"`
}

type CapOffMap struct {
	Tools  CapNames `json:"tools"`
	Routes CapNames `json:"routes"`
	Files  CapCount `json:"files"`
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

// capInputs is what one computation reads; each nil or false is unmeasured.
type capInputs struct {
	Domains []capDomain
	Seats   []Seat
	// Live is the tools the MCP servers register (name -> server dir); nil: not kept.
	Live map[string]string
	// Overview is the MCP overview of the scanned tools.json; nil: not kept.
	Overview *CapOverview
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
		CallsMeasured: in.Calls != nil, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{}}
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

	// MCP overview: servers per tool, naming, redundancy, get/list pairs.
	servers := map[string][]string{}
	naming := map[string]CapNaming{}
	dup := map[string]CapRedundant{}
	toolRoutes := map[string]bool{}
	var allTools []string
	if in.Overview != nil {
		for name, sv := range in.Overview.Servers {
			servers[name] = sv
			allTools = append(allTools, name)
		}
		for _, rt := range in.Overview.Routes {
			if rt != "" {
				toolRoutes[routePath(rt)] = true
			}
		}
		for _, n := range in.Overview.Naming {
			naming[n.Tool] = n
		}
		for _, r := range in.Overview.Redundant {
			dup[r.Tool] = r
		}
	} else {
		for name := range in.Live {
			allTools = append(allTools, name)
		}
	}
	getList := getListPairs(allTools)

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
	for _, d := range in.Domains {
		for _, r := range d.Contracts.RequestResponse {
			contractPaths[r.Path] = true
		}
		for _, cmd := range d.Contracts.Commands {
			if cmd.Kind == "mcp_tool" && cmd.Name != "" {
				contractTools[cmd.Name] = true
			}
		}
	}

	for _, l := range lines {
		cl := CapLine{Seat: l.seat.Seat, Title: l.seat.Title, Domains: l.domains, Shared: map[string][]string{},
			Routes: []CapRoute{}, Tools: []CapTool{}, Actions: []CapAction{}, Events: []CapEvent{}, Storage: []CapStorage{},
			Probes: CapProbes{Naming: []CapNaming{}, Duplicate: []CapRedundant{}, GetList: []CapGetList{}}}
		if c.CallsMeasured {
			cl.Probes.UnusedRoutes = []string{}
		}
		mine := map[string]bool{}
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
			for _, r := range d.Contracts.RequestResponse {
				cr := CapRoute{Domain: dID, Method: r.Method, Path: r.Path, Handler: r.Handler, Consumers: nonNil(r.Consumers), CallsMeasured: c.CallsMeasured}
				if c.CallsMeasured {
					n := int(in.Calls[r.Path].Total)
					cr.Calls = &n
					if n == 0 {
						cl.Probes.UnusedRoutes = append(cl.Probes.UnusedRoutes, r.Method+" "+r.Path)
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
					mine[cmd.Name] = true
					if n, ok := naming[cmd.Name]; ok {
						cl.Probes.Naming = append(cl.Probes.Naming, n)
					}
					if r, ok := dup[cmd.Name]; ok {
						cl.Probes.Duplicate = append(cl.Probes.Duplicate, r)
					}
				case "action":
					id := cmd.ID
					if id == "" {
						id = cmd.Name
					}
					cl.Actions = append(cl.Actions, CapAction{Domain: dID, ID: id, Tier: cmd.Tier, Route: cmd.Route})
				}
			}
			for _, e := range d.Contracts.Events {
				cl.Events = append(cl.Events, CapEvent{Domain: dID, Type: e.Type, Guarantee: e.Guarantee, Consumers: nonNil(e.Consumers)})
			}
			for _, s := range d.Contracts.SharedStorage {
				cl.Storage = append(cl.Storage, CapStorage{Domain: dID, Table: s.Table, Owner: s.Owner})
			}
		}
		for _, p := range getList {
			for _, t := range p.Tools {
				if mine[t] {
					cl.Probes.GetList = append(cl.Probes.GetList, p)
					break
				}
			}
		}
		cl.Counts = CapCounts{Routes: len(cl.Routes), Tools: len(cl.Tools), Actions: len(cl.Actions), Events: len(cl.Events), Storage: len(cl.Storage)}
		c.Lines = append(c.Lines, cl)
	}
	sort.Slice(c.Lines, func(i, j int) bool { return c.Lines[i].Seat < c.Lines[j].Seat })

	// Off the map.
	c.OffMap.Tools = CapNames{Names: []string{}}
	if in.Live != nil {
		c.OffMap.Tools.Measured = true
		for name := range in.Live {
			if !contractTools[name] {
				c.OffMap.Tools.Names = append(c.OffMap.Tools.Names, name)
			}
		}
		sort.Strings(c.OffMap.Tools.Names)
		c.OffMap.Tools.Count = len(c.OffMap.Tools.Names)
	} else {
		c.OffMap.Tools.Note = "no scan has kept the MCP servers' tools yet"
	}
	c.OffMap.Routes = CapNames{Names: []string{}}
	if in.Overview != nil {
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
		c.OffMap.Routes.Note = "the MCP tools' routes (tools.json) are not read: no scan kept them yet, or the overview is not lent on this platform"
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

// routePath is a tool route's path: the method, a query and a trailing
// slash left off ("GET /api/v1/x?y=1" -> "/api/v1/x").
func routePath(r string) string {
	if i := strings.IndexByte(r, ' '); i >= 0 {
		r = r[i+1:]
	}
	if i := strings.IndexByte(r, '?'); i >= 0 {
		r = r[:i]
	}
	return r
}

// getListPairs is each noun both a get_ and a list_ tool name.
func getListPairs(tools []string) []CapGetList {
	by := map[string]map[string]bool{}
	for _, t := range tools {
		var noun string
		switch {
		case strings.HasPrefix(t, "get_"):
			noun = t[len("get_"):]
		case strings.HasPrefix(t, "list_"):
			noun = t[len("list_"):]
		default:
			continue
		}
		noun = strings.TrimSuffix(noun, "s")
		if by[noun] == nil {
			by[noun] = map[string]bool{}
		}
		by[noun][t] = true
	}
	var out []CapGetList
	for noun, set := range by {
		var get, list bool
		var names []string
		for t := range set {
			names = append(names, t)
			get = get || strings.HasPrefix(t, "get_")
			list = list || strings.HasPrefix(t, "list_")
		}
		if get && list {
			sort.Strings(names)
			out = append(out, CapGetList{Noun: noun, Tools: names})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Noun < out[j].Noun })
	return out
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

// keepMCPToolsJSON keeps main's tools.json for the capabilities' overview.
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
	if in.MCPOverview != nil {
		if raw, err := s.kept().Read(keptMCPToolsJSON); err == nil && raw != nil {
			if o, err := in.MCPOverview(raw); err == nil {
				ci.Overview = &o
			} else {
				slog.Warn("catalog: capabilities: the kept tools.json does not read", "err", err)
			}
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
// capabilities; with line, that line alone (off_map stays whole: off the map
// belongs to no line).
type CapabilitiesRoute struct{ Scanner *Scanner }

func (rt CapabilitiesRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, err := rt.Scanner.kept().Read(keptCapabilities)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if raw == nil {
		writeJSON(w, http.StatusOK, Capabilities{Version: Version, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{},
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
