package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"regexp"
	"slices"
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

// CapabilitiesWindow is the window the routes' calls are counted over: a
// week, so a route called weekly (a release, a law change) is not read as
// unused (24 hours flagged 206 of 242 on PROD, 12-08). Prometheus keeps more
// than ten days.
const CapabilitiesWindow = 7 * 24 * time.Hour

// capabilitiesRules say how each probe and count is judged.
var capabilitiesRules = CapRules{
	UnusedRoute: "a contract GET route with 0 requests in the window (http_requests_total by chi pattern, every method); writes with 0 requests are quiet_writes, not flagged: emergency and rare writes are quiet by design; a read whose contract row says why it stays (quiet_kept) is listed under unused_kept, not flagged; only when the requests were read",
	Naming:      "mcp/platform/naming.json (tools.json naming section): its findings as written, each on the line whose domains' contracts name the tool",
	Calls:       "requests to the route's path over the window, every method together; calls_measured false with the reason when not read, never 0 by default (LAW-8)",
	Lines:       "a line is an owner seat of the roster; its domains are its domain and also_domains; shared names the other seats that take the same domain's unsliced part",
	Slices: "line_slices in the platform's ownership table: a route belongs to the slice its handler's package (buildings, paths) or its own path (routes) falls under, " +
		"the most specific one (a routes match before a paths match, then the longer prefix; a tie goes to each); a tool or an action follows its routes in that domain; " +
		"a line holding a slice of a domain takes only what its slice matches; the rest of the domain (unmatched routes, events, storage) goes to the seats sitting it without a slice, " +
		"to all its seats but those with an empty slice when each holds one; a row with rest true takes the rest in their place; a row's tools take those MCP tools by name, before any route; a row naming no building, path, route or tool is an empty slice: that line takes nothing of the domain",
	Totals: "over the lines' domains, each domain once however many lines sit it; flagged counts each unused route and each MCP finding once",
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
	CallsMeasured   bool   `json:"calls_measured"`
	CallsUnmeasured string `json:"calls_unmeasured,omitempty"`
	// CallsAt is when the calls were read; CallsStale is why they are not
	// this round's (an earlier read stands in, up to a day old).
	CallsAt            *time.Time `json:"calls_at,omitempty"`
	CallsStale         string     `json:"calls_stale,omitempty"`
	Rules              CapRules   `json:"rules"`
	Totals             CapTotals  `json:"totals"`
	Lines              []CapLine  `json:"lines"`
	DomainsWithoutLine []string   `json:"domains_without_line"`
	// Domains is each domain's own account of its business (LAW-10 self
	// description) and the lines that sit it, so one read shows domain ->
	// meaning -> line (m_01M9BYB1SQ). Nil (null) when the domain pages were
	// not assembled this round.
	Domains []CapDomainSense `json:"domains"`
	// TableUses is each domain's SQL on a table another domain owns (S12's
	// list); nil (null) when the packages' SQL was not read this round.
	TableUses  []CapTableUse `json:"table_uses"`
	tablePairs int
	// PrefixSpread is the URL prefixes (the segment after /api/v1/) whose
	// contract routes sit in more than one domain: a path that does not say
	// its owner. Recorded only; no gate reads it.
	PrefixSpread []CapPrefix `json:"prefix_spread"`
	// NamingMeasured is false when no tools.json naming section was kept;
	// NamingOutside is its outside list as written (servers not judged).
	NamingMeasured bool         `json:"naming_measured"`
	NamingOutside  []CapOutside `json:"naming_outside"`
	// MCPUnplaced is the naming findings on tools no line carries (in no
	// contract, or in the contract of a domain no line sits), as written;
	// nil (null) when no naming section was kept.
	MCPUnplaced *CapUnplaced `json:"mcp_unplaced"`
	// ByServer is the live MCP tools by the server that hosts them, beside
	// the lines they belong to by route: live, how many of them some line
	// holds, and which lines. Nil (null) when no scan kept the servers.
	ByServer map[string]*CapServer `json:"by_server"`
	Gaps     CapGaps               `json:"gaps"`
	// NamingUnjudged is tools.json's naming.unjudged as written (a rule ->
	// the tool names it cannot judge); nil (null) without a naming section.
	NamingUnjudged map[string][]string `json:"naming_unjudged"`
	// NamingKept is tools.json's naming.kept as written: findings the MCP line
	// keeps on purpose, each with its reason (m_01M9A8NH1P0E); empty when none
	// or without a naming section.
	NamingKept []CapKept `json:"naming_kept"`
	// SliceProblems are the line_slices rows (or parts of them) this read
	// could not use, each with why; empty when all were used.
	SliceProblems []string `json:"slice_problems"`
	// Standard is the structure standard, one number per row toward its
	// target, with the best reached (standard.go); record only.
	Standard []CapStandard `json:"standard"`
	// ToolSplitsKept is the tools S5 does not count: their contract row
	// says why they stay apart from their route's domain (split_kept).
	ToolSplitsKept []CapToolKept `json:"tool_splits_kept"`
	// DuplicateTools is the MCP tools more than one contract row names,
	// "name (domain, domain)": a tool belongs to one domain once. Each
	// line lists such a tool once.
	DuplicateTools []string  `json:"duplicate_tools"`
	OffMap         CapOffMap `json:"off_map"`
}

type CapRules struct {
	UnusedRoute string `json:"unused_route"`
	Naming      string `json:"naming"`
	Calls       string `json:"calls"`
	Lines       string `json:"lines"`
	Slices      string `json:"slices"`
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
	// GetRoutesNoBlock counts each contract GET route once (CapCounts).
	GetRoutesNoBlock *int `json:"get_routes_no_block"`
}

// CapLine is one line: an owner seat and what its domains open.
type CapLine struct {
	Seat  string `json:"seat"`
	Title string `json:"title,omitempty"`
	// KeptBy is the seat that keeps this one while no session sits it: its
	// liaison's own seat.
	KeptBy  string              `json:"kept_by,omitempty"`
	Domains []string            `json:"domains"`
	Shared  map[string][]string `json:"shared"`
	Routes  []CapRoute          `json:"routes"`
	Tools   []CapTool           `json:"tools"`
	Actions []CapAction         `json:"actions"`
	Events  []CapEvent          `json:"events"`
	Storage []CapStorage        `json:"storage"`
	// Blocks is the ids of the UI registry's blocks whose line is this
	// seat: what a line that opens no route still delivers (#brief blocks).
	// Nil (null) when no scan kept the registry.
	Blocks []string  `json:"blocks"`
	Counts CapCounts `json:"counts"`
	Probes CapProbes `json:"probes"`
	// Slices are the line_slices rows this line holds, as the table writes
	// them (source names where each was taken from).
	Slices []CapSlice  `json:"slices"`
	Gaps   CapLineGaps `json:"gaps"`
	// Card is the business half of the seat's card as written
	// (charters/cards/<seat>.yaml); nil when the seat has no card.
	Card *CapCard `json:"card"`
}

// CapDomainSense is one domain's account of itself, as its page assembles it.
type CapDomainSense struct {
	ID    string `json:"id"`
	Name  string `json:"name,omitempty"`
	About string `json:"about"`
	// TasksCount is how many things one comes to the domain for (its tasks).
	TasksCount int `json:"tasks_count"`
	// Self is whether the domain keeps its own self-description file.
	Self  bool     `json:"self"`
	Lines []string `json:"lines"`
	// Tests are how its cut stands (domaintests.go).
	Tests []DomainTest `json:"tests"`
}

// CapCard is what a seat's card promises the business, as written.
type CapCard struct {
	ForBusiness string `json:"for_business"`
	Serves      string `json:"serves"`
}

// CapSlice is one row of the ownership table's line_slices: the part of a
// domain one line holds when several lines share it.
type CapSlice struct {
	Seat      string   `json:"seat"`
	Domain    string   `json:"domain"`
	Buildings []string `json:"buildings,omitempty"`
	Paths     []string `json:"paths,omitempty"`
	Routes    []string `json:"routes,omitempty"`
	// Tools names MCP tools of the domain's contract this line holds by
	// name, whatever their routes: for tools with no platform route.
	Tools []string `json:"tools,omitempty"`
	// Rest: this line takes the domain's unsliced rest (what no slice
	// matches), in place of the seats sitting it without a slice.
	Rest   bool   `json:"rest,omitempty"`
	Source string `json:"source"`
}

type CapRoute struct {
	Domain        string   `json:"domain"`
	Method        string   `json:"method"`
	Path          string   `json:"path"`
	Handler       string   `json:"handler,omitempty"`
	Consumers     []string `json:"consumers"`
	Calls         *int     `json:"calls"`
	CallsMeasured bool     `json:"calls_measured"`
	// CallsWhy says why calls is not measured when the others are.
	CallsWhy string `json:"calls_why,omitempty"`
	// Blocks is the registered UI blocks whose reads name the route, by
	// blockRouteKey; [] when none, null when the registry is not kept.
	Blocks []string `json:"blocks"`
	// NoBlockWhy is why the registry says the route needs no block.
	NoBlockWhy string `json:"no_block_why,omitempty"`
	// Means and Category are the contract row's own (capDomain), as written;
	// absent when the row says none.
	Means    string `json:"means,omitempty"`
	Category string `json:"category,omitempty"`
	// Counts, Gives and Example are the contract row's own too (capDomain),
	// absent when the row says none.
	Counts  string `json:"counts,omitempty"`
	Gives   string `json:"gives,omitempty"`
	Example string `json:"example,omitempty"`
	// Takes is the contract row's own too: the query parameters it is asked
	// with, absent when the row says none ([] when it says it takes none).
	Takes *[]CapTake `json:"takes,omitempty"`
}

// CapTake is one parameter a route takes, as the SDK's standard/1 writes
// it: must when asking without it is refused (HTTP 400); About says what it
// is, and a rule a lone must cannot say (one of two).
type CapTake struct {
	Name  string `json:"name"`
	Must  bool   `json:"must,omitempty"`
	About string `json:"about,omitempty"`
}

// takesOf is a row's takes when it is a list of CapTake, else nil.
func takesOf(raw json.RawMessage) *[]CapTake {
	var ts []CapTake
	if len(raw) == 0 || raw[0] != '[' || json.Unmarshal(raw, &ts) != nil {
		return nil
	}
	return &ts
}

// uncountedRoutes are routes the request counter does not record, so their
// calls cannot be read: scraping /metrics is not traffic (httpmetrics).
// Read as 0 they were flagged unused while Prometheus scraped them (12-08).
var uncountedRoutes = map[string]string{
	"/metrics": "the request counter does not record scrapes of /metrics (api/internal/httpmetrics)",
}

type CapTool struct {
	Domain  string   `json:"domain"`
	Name    string   `json:"name"`
	Servers []string `json:"servers"`
	Routes  []string `json:"routes"`
	// Live is false when no MCP server registers the tool at the scanned commit.
	Live bool `json:"live"`
	// Category is the contract row's own; what a tool means its server says.
	Category string `json:"category,omitempty"`
	// Counts, Gives and Example: see CapRoute; a tool row's own.
	Counts  string `json:"counts,omitempty"`
	Gives   string `json:"gives,omitempty"`
	Example string `json:"example,omitempty"`
	// Takes: see CapRoute; absent too when the row writes it other than
	// as a list.
	Takes *[]CapTake `json:"takes,omitempty"`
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
	// Stream is true for one kept to be read back in order (the contract's
	// event_streams).
	Stream bool `json:"stream,omitempty"`
	// Means and Category: see CapRoute.
	Means    string `json:"means,omitempty"`
	Category string `json:"category,omitempty"`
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
	Blocks  int            `json:"blocks"`
	Flagged int            `json:"flagged"`
	Tiers   map[string]int `json:"tiers"`
	// GetRoutesNoBlock is its contract GET routes no registered block reads
	// (health checks and the ones the registry says need none out),
	// scripts/ui-blocks/scan.py's routes_no_block; null when the registry is not kept.
	GetRoutesNoBlock *int `json:"get_routes_no_block"`
}

type CapProbes struct {
	// UnusedRoutes is nil (null) when the calls were not read: unknown, not none.
	UnusedRoutes []string `json:"unused_routes"`
	// QuietWrites is the contract routes other than GET with 0 requests in
	// the window ("POST /path"): rare by design (cordon, rollback, reject),
	// so not flagged; nil (null) when the calls were not read.
	QuietWrites []string `json:"quiet_writes"`
	// UnusedKept is the GET routes with 0 requests whose contract row says
	// why they stay (quiet_kept); not flagged; nil (null) when the calls were
	// not read.
	UnusedKept []CapRouteKept `json:"unused_kept"`
	// MCP is the naming findings on this line's tools; nil (null) when no
	// naming section was kept.
	MCP []CapFinding `json:"mcp"`
}

// CapRouteKept is a quiet read its domain keeps, with the reason.
type CapRouteKept struct {
	Route string `json:"route"`
	Why   string `json:"why"`
}

// CapToolKept is a tool with the reason it is not flagged.
type CapToolKept struct {
	Tool string `json:"tool"`
	Why  string `json:"why"`
}

// CapPrefix is one URL prefix and its contract routes per domain.
type CapPrefix struct {
	Prefix  string         `json:"prefix"`
	Domains map[string]int `json:"domains"`
}

// CapServer is one MCP server's live tools and the lines that hold them.
type CapServer struct {
	Live    int            `json:"live"`
	OnLines int            `json:"on_lines"`
	Lines   map[string]int `json:"lines"`
}

// CapFinding is one finding of tools.json's naming section, as written.
type CapFinding struct {
	Probe   string   `json:"probe"`
	Tool    string   `json:"tool"`
	Why     string   `json:"why"`
	Kind    string   `json:"kind,omitempty"`
	Servers []string `json:"servers,omitempty"`
	// Home is the server a duplicate tool should stay on, when the finding names one.
	Home string `json:"home,omitempty"`
}

// CapUnplaced is the findings no line shows.
type CapUnplaced struct {
	Count    int          `json:"count"`
	Findings []CapFinding `json:"findings"`
}

// CapOutside is a server the naming rules do not judge, as written.
// CapKept is a naming finding the MCP line keeps, with why it is a finding and why it stays.
type CapKept struct {
	Probe  string `json:"probe"`
	Tool   string `json:"tool"`
	Why    string `json:"why"`
	Reason string `json:"reason"`
}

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
	// RouteEntries is each off-map route with the MCP tools that call it,
	// so the domain that answers it can be found (Map interface line, 12-08).
	RouteEntries []CapOffRoute `json:"route_entries"`
	Files        CapCount      `json:"files"`
}

// CapOffRoute is a route the MCP tools call that no contract names.
type CapOffRoute struct {
	Route string   `json:"route"`
	Tools []string `json:"tools"`
}

type CapOffTool struct {
	Name             string       `json:"name"`
	Server           string       `json:"server"`
	Route            string       `json:"route,omitempty"`
	SuggestedDomains []string     `json:"suggested_domains"`
	Findings         []CapFinding `json:"findings"`
}

// CapGaps is the three differences between the contracts and the code,
// counted here so a page shows them without counting.
type CapGaps struct {
	// Unclaimed is in the code and in no domain's contract (off_map's tools
	// and routes, the same numbers).
	Unclaimed CapGapPair `json:"unclaimed"`
	// ClaimedAbsent is in a contract and not in the code.
	ClaimedAbsent CapGapPair `json:"claimed_absent"`
	// NoRoute is the live MCP tools whose tools.json entry names no route
	// and whose contract names none either.
	NoRoute CapNames `json:"no_route"`
	// RouteUnread is the live MCP tools whose tools.json entry names no
	// route though their contract does: routes the tools.json generator did
	// not read from the tool's code (a shared helper), not tools without one.
	RouteUnread CapNames `json:"route_unread"`
	// NoRouteKept is the live tools whose tools.json entry says why they
	// call no one route (no_route): judged, so not in NoRoute.
	NoRouteKept []CapToolKept `json:"no_route_kept"`
}

type CapGapPair struct {
	Tools  CapNames `json:"tools"`
	Routes CapNames `json:"routes"`
}

// CapLineGaps is a line's share of the gaps: what its contracts claim and
// the code does not have.
type CapLineGaps struct {
	ClaimedAbsent CapGapPair `json:"claimed_absent"`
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

// capEventRow is a contract's events or event_streams row.
type capEventRow struct {
	Type      string   `json:"type"`
	Guarantee string   `json:"guarantee"`
	Consumers []string `json:"consumers"`
	// Means and Category: see capDomain's RequestResponse.
	Means    string `json:"means"`
	Category string `json:"category"`
}

// capDomain is the contract fields this read needs.
type capDomain struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	// Tier is the domain's layer (0 the base); S5 reads it.
	Tier      int `json:"tier"`
	Buildings []struct {
		ID    string   `json:"id"`
		Paths []string `json:"paths"`
	} `json:"buildings"`
	Contracts struct {
		RequestResponse []struct {
			Method    string   `json:"method"`
			Path      string   `json:"path"`
			Handler   string   `json:"handler"`
			Consumers []string `json:"consumers"`
			// QuietKept is why a read with no calls is kept: rare by design
			// (on demand, read where the counter does not see it). Such a
			// route is listed under unused_kept, not flagged.
			QuietKept string `json:"quiet_kept"`
			// Means is what the thing tells one, in a sentence of plain
			// English (120 characters at most), not how it is worked out;
			// Category the domain's own word for the group it is in. Both
			// optional, the domain's line writes them, nothing checks them.
			Means    string `json:"means"`
			Category string `json:"category"`
			// Counts says what the answer counts and what it leaves out;
			// Gives the answer's shape, its top-level fields in words;
			// Example one short answer or the part of one a reader looks
			// at. Optional like Means; the SDK scores an interface's
			// definition and shape from them (sdk-map-ui m_01M9MPDNRQ).
			Counts  string `json:"counts"`
			Gives   string `json:"gives"`
			Example string `json:"example"`
			// Takes is the query parameters it is asked with (CapTake), so
			// an asker knows what a bare ask is refused for (m_01M9MPY3FB).
			Takes *[]CapTake `json:"takes"`
		} `json:"request_response"`
		Commands []struct {
			Kind   string   `json:"kind"`
			Name   string   `json:"name"`
			ID     string   `json:"id"`
			Tier   string   `json:"tier"`
			Route  string   `json:"route"`
			Routes []string `json:"routes"`
			// SplitKept says why a tool stays in this contract though its
			// route is another domain's (S5): judged, so not counted.
			SplitKept string `json:"split_kept"`
			// Category: see RequestResponse.
			Category string `json:"category"`
			// Counts, Gives and Example: see RequestResponse; for an MCP
			// tool (m_01M9MQ2CXZ).
			Counts  string `json:"counts"`
			Gives   string `json:"gives"`
			Example string `json:"example"`
			// Takes is kept raw: a row that writes it as a sentence must
			// not stop the whole table from reading (takesOf).
			Takes json.RawMessage `json:"takes"`
		} `json:"commands"`
		Events []capEventRow `json:"events"`
		// EventStreams are the events kept to be read back in order.
		EventStreams  []capEventRow `json:"event_streams"`
		SharedStorage []struct {
			Table            string `json:"table"`
			Owner            string `json:"owner"`
			ReadShapeVersion int    `json:"read_shape_version"`
		} `json:"shared_storage"`
	} `json:"contracts"`
}

// capToolsDoc is the parts of main's api/internal/mcp/tools.json (written by
// the MCP's gen:tools) this read takes: servers, tool routes, naming.
// capToolEntry is one tools.json entry.
type capToolEntry struct {
	Name  string `json:"name"`
	Route string `json:"route"`
	// NoRoute says why a tool calls no one platform route (the MCP line's
	// convention: route or no_route on every entry).
	NoRoute string `json:"no_route,omitempty"`
}

type capToolsDoc struct {
	Servers []struct {
		Name  string   `json:"name"`
		Tools []string `json:"tools"`
	} `json:"servers"`
	Tools  []capToolEntry `json:"tools"`
	Naming *struct {
		Findings []CapFinding        `json:"findings"`
		Outside  []CapOutside        `json:"outside"`
		Unjudged map[string][]string `json:"unjudged"`
		Kept     []CapKept           `json:"kept"`
	} `json:"naming"`
}

// capInputs is what one computation reads; each nil or false is unmeasured.
type capInputs struct {
	Domains []capDomain
	// Senses is each domain's self account by id (nil: not assembled);
	// Cards each seat's card by seat id (nil: the roster's cards not kept).
	Senses map[string]CapDomainSense
	Cards  map[string]CapCard
	// Uses and Tables are the packages with the SQL they name and the
	// ownership table's "tables" rows; nil: S12 is not measured.
	Uses   *Uses
	Tables json.RawMessage
	Seats  []Seat
	// Live is the tools the MCP servers register (name -> server dir); nil: not kept.
	Live map[string]string
	// Tools is main's tools.json; nil: not kept.
	Tools *capToolsDoc
	// Calls by route path; CallsWhy is why they are missing when nil.
	Calls map[string]RouteCount
	// HeldRoutes are the routes served with no contract row, each with the
	// domain that serves it; nil: not read.
	HeldRoutes map[string]string
	CallsWhy   string
	// CallsAt, CallsStale: Capabilities'; CallsUnknown are the routes an
	// earlier read that stands in never asked about.
	CallsAt      time.Time
	CallsStale   string
	CallsUnknown map[string]bool

	// OffFiles is the files the scan could not place, summed over the
	// measured repositories; OffFilesOK false when none was measured.
	OffFiles   int
	OffFilesOK bool
	// Slices is the table's line_slices (nil: none).
	Slices []CapSlice
	// Blocks is the UI registry's blocks; nil: not kept.
	Blocks []UIBlock
	// RoutesNoBlock are the routes the UI registry says need no block.
	RoutesNoBlock []UIRouteNoBlock
	// Status is the status computed in the same round (the standard's
	// shape and import rows); nil: those rows are not measured.
	Status *Status
}

func buildCapabilities(in capInputs, now time.Time) Capabilities {
	c := Capabilities{Version: Version, At: now, Measured: len(in.Domains) > 0, CallsWindowHours: int(CapabilitiesWindow / time.Hour),
		CallsMeasured: in.Calls != nil, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{}, NamingOutside: []CapOutside{}, NamingKept: []CapKept{}}
	if in.Calls == nil {
		c.CallsUnmeasured = in.CallsWhy
		if c.CallsUnmeasured == "" {
			c.CallsUnmeasured = "the request readings are not reachable from this platform"
		}
	}
	if in.Calls != nil && !in.CallsAt.IsZero() {
		c.CallsAt, c.CallsStale = &in.CallsAt, in.CallsStale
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
			c.NamingUnjudged = in.Tools.Naming.Unjudged
			if in.Tools.Naming.Kept != nil {
				c.NamingKept = in.Tools.Naming.Kept
			}
			if c.NamingUnjudged == nil {
				c.NamingUnjudged = map[string][]string{}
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
	toolRows := map[string][]string{} // tool -> the domain of each contract row naming it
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
				toolRows[cmd.Name] = append(toolRows[cmd.Name], d.ID)
			}
		}
	}
	c.DuplicateTools = []string{}
	for name, ds := range toolRows {
		if len(ds) > 1 {
			c.DuplicateTools = append(c.DuplicateTools, name+" ("+strings.Join(ds, ", ")+")")
		}
	}
	sort.Strings(c.DuplicateTools)

	// Slices: each row's buildings resolved to paths; a row this read cannot
	// use is named in slice_problems.
	c.SliceProblems = []string{}
	isLine := map[string]bool{}
	for _, l := range lines {
		isLine[l.seat.Seat] = true
	}
	type held struct {
		seat          string
		paths, routes []string
	}
	slicesOf := map[string][]held{}               // domain -> its slices
	holds := map[string]map[string]bool{}         // domain -> seats holding a slice of it
	lineSlices := map[string][]CapSlice{}         // seat -> its rows
	empty := map[string]map[string]bool{}         // domain -> seats holding an empty slice of it
	rests := map[string][]string{}                // domain -> seats whose slice takes its rest
	toolSeats := map[string]map[string][]string{} // domain -> tool named by a slice -> seats
	for i, sl := range in.Slices {
		at := fmt.Sprintf("line_slices[%d] (%s, %s)", i, sl.Seat, sl.Domain)
		d, ok := byID[sl.Domain]
		if !isLine[sl.Seat] {
			c.SliceProblems = append(c.SliceProblems, at+": not an owner seat of the roster with a domain")
			continue
		}
		if !ok {
			c.SliceProblems = append(c.SliceProblems, at+": no such domain in the table")
			continue
		}
		h := held{seat: sl.Seat, routes: sl.Routes}
		h.paths = append(h.paths, sl.Paths...)
		for _, b := range sl.Buildings {
			found := false
			for _, db := range d.Buildings {
				if db.ID == b {
					h.paths = append(h.paths, db.Paths...)
					found = true
				}
			}
			if !found {
				c.SliceProblems = append(c.SliceProblems, at+": the domain declares no building "+b)
			}
		}
		for _, t := range sl.Tools {
			if toolSeats[sl.Domain] == nil {
				toolSeats[sl.Domain] = map[string][]string{}
			}
			if !slices.Contains(toolSeats[sl.Domain][t], sl.Seat) {
				toolSeats[sl.Domain][t] = append(toolSeats[sl.Domain][t], sl.Seat)
			}
		}
		if sl.Rest && !slices.Contains(rests[sl.Domain], sl.Seat) {
			rests[sl.Domain] = append(rests[sl.Domain], sl.Seat)
		}
		if len(h.paths)+len(h.routes) == 0 && len(sl.Buildings) > 0 && !sl.Rest {
			c.SliceProblems = append(c.SliceProblems, at+": names no building, path or route to match")
			continue
		}
		// A row naming nothing is an empty slice: the line holds no part of
		// the domain, so it does not take the unsliced rest either.
		if len(h.paths)+len(h.routes)+len(sl.Tools) == 0 && !sl.Rest {
			if empty[sl.Domain] == nil {
				empty[sl.Domain] = map[string]bool{}
			}
			empty[sl.Domain][sl.Seat] = true
		}
		if sl.Source == "" {
			c.SliceProblems = append(c.SliceProblems, at+": no source")
		}
		slicesOf[sl.Domain] = append(slicesOf[sl.Domain], h)
		if holds[sl.Domain] == nil {
			holds[sl.Domain] = map[string]bool{}
		}
		holds[sl.Domain][sl.Seat] = true
		lineSlices[sl.Seat] = append(lineSlices[sl.Seat], sl)
	}
	// whole: the seats taking a domain's unsliced part.
	whole := map[string][]string{}
	for dID, seats := range rests {
		whole[dID] = seats
	}
	for dID, seats := range sitting {
		if len(rests[dID]) > 0 {
			continue
		}
		for _, st := range seats {
			if !holds[dID][st] {
				whole[dID] = append(whole[dID], st)
			}
		}
		if len(whole[dID]) == 0 {
			for _, st := range seats {
				if !empty[dID][st] {
					whole[dID] = append(whole[dID], st)
				}
			}
		}
	}
	// routeSeats: the seats a contract route of dID goes to.
	routeSeats := func(dID, path, handler string) []string {
		pkg := handlerPackage(handler)
		var best []string
		bestRank := 0
		for _, h := range slicesOf[dID] {
			rank := 0
			for _, p := range h.routes {
				if underPrefix(path, p) && 1<<16+len(p) > rank {
					rank = 1<<16 + len(p)
				}
			}
			for _, p := range h.paths {
				if pkg != "" && underPrefix(pkg, p) && len(p) > rank {
					rank = len(p)
				}
			}
			switch {
			case rank == 0:
			case rank > bestRank:
				best, bestRank = []string{h.seat}, rank
			case rank == bestRank && !slices.Contains(best, h.seat):
				best = append(best, h.seat)
			}
		}
		if best == nil {
			return whole[dID]
		}
		return best
	}
	// pathSeats: per domain, each contract path's seats over its methods.
	pathSeats := map[string]map[string][]string{}
	routeSeatsAt := map[string][][]string{} // domain -> by request_response index
	for _, d := range in.Domains {
		ps := map[string][]string{}
		for _, r := range d.Contracts.RequestResponse {
			seats := routeSeats(d.ID, r.Path, r.Handler)
			routeSeatsAt[d.ID] = append(routeSeatsAt[d.ID], seats)
			for _, st := range seats {
				if !slices.Contains(ps[r.Path], st) {
					ps[r.Path] = append(ps[r.Path], st)
				}
			}
		}
		pathSeats[d.ID] = ps
	}
	// followSeats: a tool or an action goes where its routes in dID go; none
	// of them in dID's contract, to the domain's unsliced part.
	followSeats := func(dID string, routes []string) []string {
		var out []string
		for _, rt := range routes {
			p := routePath(rt)
			seats, ok := pathSeats[dID][p]
			if !ok {
				// A route no contract of dID names: the slice whose routes it
				// falls under, the longest prefix.
				best := 0
				for _, h := range slicesOf[dID] {
					for _, pre := range h.routes {
						switch n := len(pre); {
						case !underPrefix(p, pre) || n < best:
						case n > best:
							seats, best = []string{h.seat}, n
						case !slices.Contains(seats, h.seat):
							seats = append(seats, h.seat)
						}
					}
				}
			}
			for _, st := range seats {
				if !slices.Contains(out, st) {
					out = append(out, st)
				}
			}
		}
		if out == nil {
			return whole[dID]
		}
		return out
	}

	counted := map[string]bool{} // domains already in the totals
	flagged := map[string]bool{} // unused routes and findings already in the totals
	blocksByKey := blocksByRouteKey(in.Blocks)
	noBlockWhy := noBlockByRouteKey(in.RoutesNoBlock)
	totalNoBlock := 0
	for _, l := range lines {
		seat := l.seat.Seat
		noBlock := 0
		cl := CapLine{Seat: seat, Title: l.seat.Title, Domains: l.domains, Shared: map[string][]string{},
			Routes: []CapRoute{}, Tools: []CapTool{}, Actions: []CapAction{}, Events: []CapEvent{}, Storage: []CapStorage{},
			Slices: append([]CapSlice{}, lineSlices[seat]...), KeptBy: keptBy(l.seat, in.Seats)}
		if card, ok := in.Cards[seat]; ok {
			cl.Card = &card
		}
		cl.Counts.Tiers = map[string]int{}
		if c.CallsMeasured {
			cl.Probes.UnusedRoutes = []string{}
			cl.Probes.QuietWrites = []string{}
			cl.Probes.UnusedKept = []CapRouteKept{}
		}
		if c.NamingMeasured {
			cl.Probes.MCP = []CapFinding{}
		}
		domains := append([]string{}, l.domains...)
		for _, sl := range lineSlices[seat] {
			if !slices.Contains(domains, sl.Domain) {
				domains = append(domains, sl.Domain)
			}
		}
		for _, dID := range domains {
			rest := slices.Contains(whole[dID], seat) // takes the unsliced part
			if rest {
				var others []string
				for _, s := range whole[dID] {
					if s != seat {
						others = append(others, s)
					}
				}
				if len(others) > 0 {
					sort.Strings(others)
					cl.Shared[dID] = others
				}
			}
			d, ok := byID[dID]
			if !ok {
				continue
			}
			first := !counted[dID]
			counted[dID] = true
			for i, r := range d.Contracts.RequestResponse {
				if !slices.Contains(routeSeatsAt[dID][i], seat) {
					continue
				}
				cr := CapRoute{Domain: dID, Method: r.Method, Path: r.Path, Handler: r.Handler, Consumers: nonNil(r.Consumers), CallsMeasured: c.CallsMeasured,
					Means: r.Means, Category: r.Category, Counts: r.Counts, Gives: r.Gives, Example: r.Example, Takes: r.Takes}
				if why, ok := uncountedRoutes[r.Path]; ok && c.CallsMeasured {
					cr.CallsMeasured, cr.CallsWhy = false, why
				}
				if in.CallsUnknown[r.Path] {
					cr.CallsMeasured, cr.CallsWhy = false, "new since the last read of the requests that answered"
				}
				if in.Calls[r.Path].Broken() && cr.CallsMeasured {
					cr.CallsMeasured, cr.CallsWhy = false, "its counter started over in the window"
				}
				if cr.CallsMeasured {
					n := int(in.Calls[r.Path].Total)
					cr.Calls = &n
					key := r.Method + " " + r.Path
					switch {
					case n != 0:
					case (r.Method == "GET" || r.Method == "") && r.QuietKept != "":
						cl.Probes.UnusedKept = append(cl.Probes.UnusedKept, CapRouteKept{Route: key, Why: r.QuietKept})
					case r.Method == "GET" || r.Method == "":
						cl.Probes.UnusedRoutes = append(cl.Probes.UnusedRoutes, key)
						flagged["route "+dID+" "+key] = true
					default:
						cl.Probes.QuietWrites = append(cl.Probes.QuietWrites, key)
					}
				}
				if blocksByKey != nil {
					cr.Blocks = nonNil(blocksByKey[blockRouteKey(r.Path)])
					if r.Method == "GET" {
						cr.NoBlockWhy = noBlockWhy[blockRouteKey(r.Path)]
					}
					if blockOwed(r.Method, r.Path) && len(cr.Blocks) == 0 && cr.NoBlockWhy == "" {
						noBlock++
					}
				}
				cl.Routes = append(cl.Routes, cr)
			}
			for _, cmd := range d.Contracts.Commands {
				switch cmd.Kind {
				case "mcp_tool":
					owners, named := toolSeats[dID][cmd.Name]
					if !named {
						owners = followSeats(dID, cmd.Routes)
					}
					if cmd.Name == "" || !slices.Contains(owners, seat) ||
						slices.ContainsFunc(cl.Tools, func(t CapTool) bool { return t.Name == cmd.Name && t.Domain == dID }) {
						continue
					}
					_, live := in.Live[cmd.Name]
					cl.Tools = append(cl.Tools, CapTool{Domain: dID, Name: cmd.Name, Servers: nonNil(servers[cmd.Name]), Routes: nonNil(cmd.Routes), Live: live, Category: cmd.Category,
						Counts: cmd.Counts, Gives: cmd.Gives, Example: cmd.Example, Takes: takesOf(cmd.Takes)})
					for _, f := range findings[cmd.Name] {
						cl.Probes.MCP = append(cl.Probes.MCP, f)
						flagged["mcp "+f.Probe+" "+f.Tool+" "+f.Kind] = true
					}
				case "action":
					var routes []string
					if cmd.Route != "" {
						routes = []string{cmd.Route}
					}
					if !slices.Contains(followSeats(dID, routes), seat) {
						continue
					}
					id := cmd.ID
					if id == "" {
						id = cmd.Name
					}
					cl.Actions = append(cl.Actions, CapAction{Domain: dID, ID: id, Tier: cmd.Tier, Route: cmd.Route})
					cl.Counts.Tiers[cmd.Tier]++
				}
			}
			if rest {
				for i, e := range slices.Concat(d.Contracts.Events, d.Contracts.EventStreams) {
					cl.Events = append(cl.Events, CapEvent{Domain: dID, Type: e.Type, Guarantee: e.Guarantee, Consumers: nonNil(e.Consumers),
						Stream: i >= len(d.Contracts.Events), Means: e.Means, Category: e.Category})
				}
				for _, s := range d.Contracts.SharedStorage {
					cl.Storage = append(cl.Storage, CapStorage{Domain: dID, Table: s.Table, Owner: s.Owner})
				}
			}
			if first {
				c.Totals.Routes += len(d.Contracts.RequestResponse)
				if blocksByKey != nil {
					for _, r := range d.Contracts.RequestResponse {
						k := blockRouteKey(r.Path)
						if blockOwed(r.Method, r.Path) && len(blocksByKey[k]) == 0 && noBlockWhy[k] == "" {
							totalNoBlock++
						}
					}
				}
				c.Totals.Events += len(d.Contracts.Events) + len(d.Contracts.EventStreams)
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
		if blocksByKey != nil {
			n := noBlock
			cl.Counts.GetRoutesNoBlock = &n
		}
		if in.Blocks != nil {
			cl.Blocks = []string{}
			for _, b := range in.Blocks {
				if b.Line == seat {
					cl.Blocks = append(cl.Blocks, b.ID)
				}
			}
			sort.Strings(cl.Blocks)
			cl.Counts.Blocks = len(cl.Blocks)
		}
		c.Lines = append(c.Lines, cl)
	}
	sort.Slice(c.Lines, func(i, j int) bool { return c.Lines[i].Seat < c.Lines[j].Seat })
	c.Totals.Lines = len(c.Lines)
	if blocksByKey != nil {
		c.Totals.GetRoutesNoBlock = &totalNoBlock
	}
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

	if in.Live != nil {
		holders := map[string][]string{}
		for _, l := range c.Lines {
			for _, t := range l.Tools {
				if !slices.Contains(holders[t.Name], l.Seat) {
					holders[t.Name] = append(holders[t.Name], l.Seat)
				}
			}
		}
		c.ByServer = map[string]*CapServer{}
		for name, srv := range in.Live {
			b := c.ByServer[srv]
			if b == nil {
				b = &CapServer{Lines: map[string]int{}}
				c.ByServer[srv] = b
			}
			b.Live++
			if len(holders[name]) > 0 {
				b.OnLines++
			}
			for _, st := range holders[name] {
				b.Lines[st]++
			}
		}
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
	c.OffMap.RouteEntries = []CapOffRoute{}
	if in.Tools != nil {
		c.OffMap.Routes.Measured = true
		for p := range toolRoutes {
			if !contractPaths[p] && !underContractWildcard(p, contractPaths) && !wildcardOfClaimedTools(p, routeOf, contractTools) {
				c.OffMap.Routes.Names = append(c.OffMap.Routes.Names, p)
			}
		}
		sort.Strings(c.OffMap.Routes.Names)
		c.OffMap.Routes.Count = len(c.OffMap.Routes.Names)
		for _, p := range c.OffMap.Routes.Names {
			e := CapOffRoute{Route: p, Tools: []string{}}
			for t, r := range routeOf {
				if r == p {
					e.Tools = append(e.Tools, t)
				}
			}
			sort.Strings(e.Tools)
			c.OffMap.RouteEntries = append(c.OffMap.RouteEntries, e)
		}
		c.OffMap.Routes.Note = "the routes the MCP tools call (tools.json) that no domain's request_response names"
	} else {
		c.OffMap.Routes.Note = "no scan has kept main's tools.json yet"
	}
	c.OffMap.Files = CapCount{Measured: in.OffFilesOK, Count: in.OffFiles, Note: "files the scan could not place, summed over the measured repositories (status.inventory off_map)"}
	if !in.OffFilesOK {
		c.OffMap.Files.Note = "no repository's scan is measured yet"
	}
	c.gaps(in, contractTools, routeOf)
	c.PrefixSpread = prefixSpread(in.Domains)
	c.Domains = domainSenses(in, c.Lines)
	if uses, pairs, ok := tableUses(in.Uses, in.Tables, openReads(in.Domains)); ok {
		c.TableUses, c.tablePairs = uses, pairs
	}
	testDomains(&c, in.Status)
	if !c.Measured {
		c.Note = "no scanned table names its domains yet"
	}
	var naming []string
	if in.Tools != nil && in.Tools.Naming != nil {
		naming = []string{}
		for _, f := range in.Tools.Naming.Findings {
			naming = append(naming, f.Tool)
		}
	}
	splits, splitsKept := toolRouteSplits(in.Domains, pathDomains)
	c.ToolSplitsKept = splitsKept
	of := standardOf{ToolRoutes: len(toolRoutes), LiveTools: len(in.Live), ContractTools: len(contractTools), ContractItems: len(contractTools) + len(contractPaths)}
	c.Standard = standardRows(&c, splits, naming, in.Status, of)
	c.Standard = append(c.Standard, heldRoutesRow(in.HeldRoutes, c.Totals.Routes))
	return c
}

// keptBy is the seat the liaison of an unsat seat sits itself; "" for a sat
// seat, or a liaison sitting none.
func keptBy(st Seat, seats []Seat) string {
	if st.Via != "liaison" {
		return ""
	}
	for _, x := range seats {
		if x.Thread == st.Thread && x.Via == "" && x.Ended == "" && x.Kind == "owner" {
			return x.Seat
		}
	}
	return ""
}

// capCards reads the business half of each seat card the roster scan kept
// (file <seat>.yaml); nil when no roster was kept.
func (s *Scanner) capCards() map[string]CapCard {
	raw, err := s.kept().Read(keptRosterRaw)
	if err != nil || raw == nil {
		return nil
	}
	var k rosterAsWritten
	if json.Unmarshal(raw, &k) != nil {
		return nil
	}
	out := map[string]CapCard{}
	for file, v := range k.Cards {
		m, _ := v.(map[string]any)
		str := func(key string) string { x, _ := m[key].(string); return x }
		out[strings.TrimSuffix(file, ".yaml")] = CapCard{ForBusiness: str("for_business"), Serves: str("serves")}
	}
	return out
}

// toolRouteSplits is the contract MCP tools whose routes another domain's
// contract names and theirs does not ("tool (domain) -> route (domains)"):
// one capability read across two lines (S5). A tool calling down to a lower
// tier (a UI tool writing through the base's artifact store) is layering,
// not a split: only a route at the tool's tier or above counts. A tool whose
// contract row says split_kept is listed apart with its reason. Never nil.
func toolRouteSplits(domains []capDomain, pathDomains map[string][]string) ([]string, []CapToolKept) {
	tier := map[string]int{}
	for _, d := range domains {
		tier[d.ID] = d.Tier
	}
	out, kept := []string{}, []CapToolKept{}
	for _, d := range domains {
		for _, cmd := range d.Contracts.Commands {
			if cmd.Kind != "mcp_tool" {
				continue
			}
			if cmd.SplitKept != "" {
				kept = append(kept, CapToolKept{Tool: cmd.Name, Why: cmd.SplitKept})
				continue
			}
			for _, r := range cmd.Routes {
				if ds := pathDomains[r]; len(ds) > 0 && !slices.Contains(ds, d.ID) && tier[ds[0]] >= d.Tier {
					out = append(out, fmt.Sprintf("%s (%s) -> %s (%s)", cmd.Name, d.ID, r, strings.Join(ds, ", ")))
				}
			}
		}
	}
	sort.Strings(out)
	sort.Slice(kept, func(i, j int) bool { return kept[i].Tool < kept[j].Tool })
	return out, kept
}

// routesAbsentNote: why claimed_absent.routes is not measured.
const routesAbsentNote = "the routes the code registers are not kept by the map, so a contract route missing from the code cannot be told yet"

// gaps fills the top-level and per-line gaps from what buildCapabilities read.
func (c *Capabilities) gaps(in capInputs, contractTools map[string]bool, routeOf map[string]string) {
	c.Gaps.Unclaimed = CapGapPair{Tools: c.OffMap.Tools, Routes: c.OffMap.Routes}
	c.Gaps.ClaimedAbsent.Routes = CapNames{Names: []string{}, Note: routesAbsentNote}
	c.Gaps.ClaimedAbsent.Tools = CapNames{Names: []string{}}
	c.Gaps.NoRoute = CapNames{Names: []string{}}
	c.Gaps.RouteUnread = CapNames{Names: []string{}}
	if in.Live == nil {
		c.Gaps.ClaimedAbsent.Tools.Note = "no scan has kept the MCP servers' tools yet"
		c.Gaps.NoRoute.Note = "no scan has kept the MCP servers' tools yet"
		c.Gaps.RouteUnread.Note = c.Gaps.NoRoute.Note
	} else {
		c.Gaps.ClaimedAbsent.Tools.Measured = true
		for name := range contractTools {
			if _, ok := in.Live[name]; !ok {
				c.Gaps.ClaimedAbsent.Tools.Names = append(c.Gaps.ClaimedAbsent.Tools.Names, name)
			}
		}
		sort.Strings(c.Gaps.ClaimedAbsent.Tools.Names)
		c.Gaps.ClaimedAbsent.Tools.Count = len(c.Gaps.ClaimedAbsent.Tools.Names)
		c.Gaps.ClaimedAbsent.Tools.Note = "contract mcp_tool names no MCP server registers"
		if in.Tools == nil {
			c.Gaps.NoRoute.Note = "no scan has kept main's tools.json yet"
			c.Gaps.RouteUnread.Note = c.Gaps.NoRoute.Note
		} else {
			c.Gaps.NoRoute.Measured = true
			c.Gaps.RouteUnread.Measured = true
			contractRouted := map[string]bool{}
			for _, d := range in.Domains {
				for _, cmd := range d.Contracts.Commands {
					if cmd.Kind == "mcp_tool" && len(cmd.Routes) > 0 {
						contractRouted[cmd.Name] = true
					}
				}
			}
			inFile, noRouteWhy := map[string]bool{}, map[string]string{}
			for _, t := range in.Tools.Tools {
				inFile[t.Name] = true
				if t.NoRoute != "" {
					noRouteWhy[t.Name] = t.NoRoute
				}
			}
			c.Gaps.NoRouteKept = []CapToolKept{}
			for name := range in.Live {
				// A tool tools.json has no entry for (a server outside it,
				// naming_outside) has a route nobody read, not none.
				switch {
				case !inFile[name] || routeOf[name] != "":
				case contractRouted[name]:
					c.Gaps.RouteUnread.Names = append(c.Gaps.RouteUnread.Names, name)
				case noRouteWhy[name] != "":
					c.Gaps.NoRouteKept = append(c.Gaps.NoRouteKept, CapToolKept{Tool: name, Why: noRouteWhy[name]})
				default:
					c.Gaps.NoRoute.Names = append(c.Gaps.NoRoute.Names, name)
				}
			}
			sort.Strings(c.Gaps.NoRoute.Names)
			sort.Slice(c.Gaps.NoRouteKept, func(i, j int) bool { return c.Gaps.NoRouteKept[i].Tool < c.Gaps.NoRouteKept[j].Tool })
			c.Gaps.NoRoute.Count = len(c.Gaps.NoRoute.Names)
			c.Gaps.NoRoute.Note = "live MCP tools whose tools.json entry names no route and whose contract names none; tools of servers tools.json does not cover (naming_outside) are left out"
			sort.Strings(c.Gaps.RouteUnread.Names)
			c.Gaps.RouteUnread.Count = len(c.Gaps.RouteUnread.Names)
			c.Gaps.RouteUnread.Note = "live MCP tools whose contract names a route that their tools.json entry lacks: the generator did not read it"
		}
	}
	for i := range c.Lines {
		l := &c.Lines[i]
		g := CapGapPair{Tools: CapNames{Names: []string{}, Measured: in.Live != nil}, Routes: CapNames{Names: []string{}, Note: routesAbsentNote}}
		if in.Live != nil {
			for _, t := range l.Tools {
				if !t.Live && !slices.Contains(g.Tools.Names, t.Name) {
					g.Tools.Names = append(g.Tools.Names, t.Name)
				}
			}
			sort.Strings(g.Tools.Names)
			g.Tools.Count = len(g.Tools.Names)
		} else {
			g.Tools.Note = "no scan has kept the MCP servers' tools yet"
		}
		l.Gaps.ClaimedAbsent = g
	}
}

// handlerPackage is the package path of a contract handler
// ("api/internal/bus/hostdeploy.HandleDesired" -> "api/internal/bus/hostdeploy").
func handlerPackage(h string) string {
	i := strings.LastIndex(h, "/")
	if j := strings.Index(h[i+1:], "."); j >= 0 {
		return h[:i+1+j]
	}
	return h
}

// underPrefix: s is p or lies under it ("a/b" is under "a", "ab" is not).
func underPrefix(s, p string) bool {
	p = strings.TrimSuffix(p, "/")
	return p != "" && (s == p || strings.HasPrefix(s, p+"/"))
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
// tools, the status's inventory and in's requests, keeps them, and returns the
// domains with their tests.
func (s *Scanner) keepCapabilities(ctx context.Context, in StatusInputs, st *Status) []CapDomainSense {
	inventory := st.Inventory
	k, ok := s.keptSections()
	if !ok {
		return nil
	}
	var ci capInputs
	if json.Unmarshal(k.Domains, &ci.Domains) != nil || len(ci.Domains) == 0 {
		return nil
	}
	ci.Seats = s.seatsDoc().Seats
	ci.Senses = map[string]CapDomainSense{}
	for _, d := range ci.Domains {
		if page, ok := s.assembleDomain(d.ID); ok {
			ci.Senses[d.ID] = CapDomainSense{About: page.About, TasksCount: len(page.Tasks), Self: page.Self != nil}
		}
	}
	if len(ci.Senses) == 0 {
		ci.Senses = nil // no page assembled: S16 unknown, not every domain without about
	}
	ci.Cards = s.capCards()
	ci.Tables = k.Tables
	if in.Uses != nil {
		if u, measured, err := in.Uses(ctx, k.Repo); err == nil && measured {
			ci.Uses = &u
		}
	}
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
	if b, ok := s.UIBlocks(); ok {
		ci.Blocks, ci.RoutesNoBlock = b.Blocks, b.RoutesNoBlock
		if ci.Blocks == nil {
			ci.Blocks = []UIBlock{}
		}
	}
	if len(k.LineSlices) > 0 {
		if err := json.Unmarshal(k.LineSlices, &ci.Slices); err != nil {
			slog.Warn("catalog: capabilities: the table's line_slices do not read", "err", err)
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
		s.readRouteCalls(&ci, paths, func() (map[string]RouteCount, error) {
			return in.Requests(ctx, paths, CapabilitiesWindow)
		})
	}
	for _, r := range inventory {
		if r.Measured {
			ci.OffFiles += r.OffMap
			ci.OffFilesOK = true
		}
	}
	ci.Status, ci.HeldRoutes = st, s.heldRoutes()
	c := buildCapabilities(ci, s.now())
	c.Standard = append(c.Standard, s.outOfDomainRow())
	s.keepStandardBest(c.Standard, c.At)
	s.keepStandardSteps(c.Standard, c.At, k.Commit)
	c.Commit = k.Commit
	raw, err := json.Marshal(c)
	if err != nil {
		return nil
	}
	if err := s.kept().Write(keptCapabilities, raw); err != nil {
		slog.Warn("catalog: keep capabilities", "err", err)
	}
	return c.Domains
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
		writeJSON(w, http.StatusOK, Capabilities{Version: Version, Rules: capabilitiesRules, Lines: []CapLine{}, DomainsWithoutLine: []string{}, NamingOutside: []CapOutside{}, NamingKept: []CapKept{},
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

// prefixSpread counts each domain's contract routes under each /api/v1/<x>
// prefix and keeps the prefixes more than one domain holds, by prefix.
func prefixSpread(domains []capDomain) []CapPrefix {
	by := map[string]map[string]int{}
	for _, d := range domains {
		for _, r := range d.Contracts.RequestResponse {
			pre, ok := apiPrefix(r.Path)
			if !ok {
				continue
			}
			if by[pre] == nil {
				by[pre] = map[string]int{}
			}
			by[pre][d.ID]++
		}
	}
	out := []CapPrefix{}
	for pre, ds := range by {
		if len(ds) > 1 {
			out = append(out, CapPrefix{Prefix: pre, Domains: ds})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Prefix < out[j].Prefix })
	return out
}

// domainSenses lists every contract domain's self account in the table's
// order, with the lines that sit it; nil when no page was assembled.
func domainSenses(in capInputs, lines []CapLine) []CapDomainSense {
	if in.Senses == nil {
		return nil
	}
	seats := map[string][]string{}
	for _, l := range lines {
		for _, d := range l.Domains {
			seats[d] = append(seats[d], l.Seat)
		}
	}
	out := make([]CapDomainSense, 0, len(in.Domains))
	for _, d := range in.Domains {
		ds := in.Senses[d.ID]
		ds.ID, ds.Name = d.ID, d.Name
		ds.Lines = append([]string{}, seats[d.ID]...)
		sort.Strings(ds.Lines)
		out = append(out, ds)
	}
	return out
}

// apiPrefix is a path's first segment under /api/v1/ ("/api/v1/agentrt").
func apiPrefix(path string) (string, bool) {
	rest, ok := strings.CutPrefix(path, "/api/v1/")
	if !ok {
		return "", false
	}
	pre, _, _ := strings.Cut(rest, "/")
	return "/api/v1/" + pre, true
}

// wildcardOfClaimedTools: a tool route ending in "/*" (save_engine_reads reads
// any GET route) is not one route a contract could name; it counts as off the
// map only while a tool calling it is itself off the map (m_01M9BCRAJK).
func wildcardOfClaimedTools(p string, routeOf map[string]string, contractTools map[string]bool) bool {
	if !strings.HasSuffix(p, "/*") {
		return false
	}
	for t, r := range routeOf {
		if r == p && !contractTools[t] {
			return false
		}
	}
	return true
}

// blockParam and blockProbe are scripts/ui-blocks/scan.py's PARAM and
// PROBE_ROUTE: one rule for which routes a block reads (m_01M9BKQQGP).
var (
	blockParam = regexp.MustCompile(`<[^>]+>|\{[^}]+\}`)
	blockProbe = regexp.MustCompile(`/(health|healthz|readyz|livez)$`)
)

// blockRouteKey is scan.py's route_key: no query, no trailing slash, path
// parameters as *.
func blockRouteKey(path string) string {
	path, _, _ = strings.Cut(path, "?")
	return blockParam.ReplaceAllString(strings.TrimRight(path, "/"), "*")
}

// blockOwed: a contract GET route other than a liveness probe: with those no
// block reads and the registry does not excuse, scan.py's routes_no_block.
func blockOwed(method, path string) bool {
	return method == "GET" && !blockProbe.MatchString(blockRouteKey(path))
}

// noBlockByRouteKey maps each route the registry says needs no block to why;
// one with no why is not excused (scan.py's exempt_routes).
func noBlockByRouteKey(rows []UIRouteNoBlock) map[string]string {
	out := map[string]string{}
	for _, r := range rows {
		if r.Why != "" {
			out[blockRouteKey(r.Route)] = r.Why
		}
	}
	return out
}

// blocksByRouteKey maps each route key the blocks read to their ids, sorted;
// nil when the registry is not kept.
func blocksByRouteKey(blocks []UIBlock) map[string][]string {
	if blocks == nil {
		return nil
	}
	out := map[string][]string{}
	for _, b := range blocks {
		for _, r := range b.Reads {
			k := blockRouteKey(r)
			if !slices.Contains(out[k], b.ID) {
				out[k] = append(out[k], b.ID)
			}
		}
	}
	for _, ids := range out {
		sort.Strings(ids)
	}
	return out
}

// underContractWildcard: a contract row ending in "/*" (a proxy mount such
// as /api/v1/plugins/market-data/api/*) names every path under it, so a tool
// calling one of them is on the map (PROD 12-08: market_data_doctor's
// .../api/market/doctor read as off the map).
func underContractWildcard(p string, contractPaths map[string]bool) bool {
	for c := range contractPaths {
		if prefix, ok := strings.CutSuffix(c, "/*"); ok && strings.HasPrefix(p, prefix+"/") {
			return true
		}
	}
	return false
}
