package catalog

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"sort"
	"time"
)

// The structure standard (the map line's judgement, owner_said 4be473e9; the
// list agreed with the SDK map block, m_01M9BPK5F6): each row is one number
// the live structure should bring to its target, and the best it has reached,
// so a step back shows. Record only: no row blocks anything; making one block
// would change a referee rule and goes to the Owner (LAW-9).
const keptStandardBest = "capabilities-standard-best"

// CapStandard is one row. Lower is better for every row (most target 0);
// Best only moves toward Target, BestAt is when it last moved. Of is how
// many things were looked at (OfWhat names them), so a 0 says "0 of 287
// routes", not nothing measured (m_01M9BXSJZ3); nil when there is no count.
//
// Why names what the value counts, for a reader of the page; "" at 0.
type CapStandard struct {
	ID       string     `json:"id"`
	Title    string     `json:"title"`
	Value    *int       `json:"value"`
	Target   int        `json:"target"`
	Of       *int       `json:"of"`
	OfWhat   string     `json:"of_what,omitempty"`
	Best     *int       `json:"best"`
	BestAt   *time.Time `json:"best_at"`
	Measured bool       `json:"measured"`
	Why      string     `json:"why"`
	// Steps is the value's last changes, oldest first (steps.go).
	Steps []Step[int] `json:"steps"`
}

type standardBest struct {
	Best   int       `json:"best"`
	BestAt time.Time `json:"best_at"`
}

// standardOf is the denominators the capabilities build knows and the rows
// cannot read back from Capabilities; 0 is "none looked at".
type standardOf struct {
	ToolRoutes    int // distinct routes the tools.json entries name
	LiveTools     int // live MCP tools
	ContractTools int // MCP tools some contract names
	ContractItems int // contract MCP tools plus contract routes
}

// standardRows reads each row's value from the capabilities and the status
// computed in the same round (st nil: the status rows are not measured).
func standardRows(c *Capabilities, toolSplits, namingTools []string, st *Status, of standardOf) []CapStandard {
	row := func(id, title string, n *int, why string) CapStandard {
		return CapStandard{ID: id, Title: title, Value: n, Measured: n != nil, Why: why}
	}
	ofN := func(r CapStandard, n int, what string) CapStandard {
		if r.Measured {
			r.Of, r.OfWhat = &n, what
		}
		return r
	}
	count := func(ok bool, n int) *int {
		if !ok {
			return nil
		}
		return &n
	}
	unused, unusedRoutes := 0, []string{}
	gets := map[string]bool{}
	for _, l := range c.Lines {
		unused += len(l.Probes.UnusedRoutes)
		for _, r := range l.Probes.UnusedRoutes {
			if !slices.Contains(unusedRoutes, r) {
				unusedRoutes = append(unusedRoutes, r)
			}
		}
		for _, r := range l.Routes {
			if r.Method == "GET" {
				gets[r.Path] = true
			}
		}
	}
	g := c.Gaps
	rows := []CapStandard{
		ofN(row("S1", "routes the MCP tools call that no domain's contract names", count(g.Unclaimed.Routes.Measured, g.Unclaimed.Routes.Count), joinWhy(g.Unclaimed.Routes.Names)), of.ToolRoutes, "routes the MCP tools call"),
		ofN(row("S2", "live MCP tools no domain's contract names", count(g.Unclaimed.Tools.Measured, g.Unclaimed.Tools.Count), joinWhy(g.Unclaimed.Tools.Names)), of.LiveTools, "live MCP tools"),
		ofN(row("S3", "tools and routes a contract names that the code does not have", count(g.ClaimedAbsent.Tools.Measured || g.ClaimedAbsent.Routes.Measured, g.ClaimedAbsent.Tools.Count+g.ClaimedAbsent.Routes.Count), joinWhy(append(append([]string{}, g.ClaimedAbsent.Tools.Names...), g.ClaimedAbsent.Routes.Names...))), of.ContractItems, "contract tools and routes"),
		ofN(row("S4", "live MCP tools with no route and no judged reason", count(g.NoRoute.Measured, g.NoRoute.Count), joinWhy(g.NoRoute.Names)), of.LiveTools, "live MCP tools"),
		ofN(row("S5", "MCP tools in another domain's contract than the route they call", count(toolSplits != nil, len(toolSplits)), joinWhy(toolSplits)), of.ContractTools, "contract MCP tools"),
		ofN(row("S6", "GET routes with 0 calls in the window and no reason kept", count(c.CallsMeasured, unused), joinWhy(unusedRoutes)), len(gets), "contract GET routes"),
		ofN(row("S7", "naming findings on MCP tools not kept with a reason", count(namingTools != nil, len(namingTools)), joinWhy(namingTools)), of.LiveTools, "live MCP tools"),
	}
	shapeRow := func(id, title, verdict string) CapStandard {
		if st == nil || st.Shape == nil || !st.Shape.Measured {
			return CapStandard{ID: id, Title: title, Why: "the domains' shapes were not measured this round"}
		}
		n, names := 0, []string{}
		for _, d := range st.Shape.Domains {
			if d.Verdict == verdict {
				n++
				names = append(names, d.ID)
			}
		}
		return ofN(row(id, title, &n, joinWhy(names)), len(st.Shape.Domains), "domains")
	}
	rows = append(rows, shapeRow("S9", "domains judged big", "big"), shapeRow("S10", "domains judged loose", "loose"))
	if st == nil || st.References == nil {
		rows = append(rows, CapStandard{ID: "S11", Title: "production imports between domains unregistered or against the layers", Why: "the domain graph is not measured this round"})
	} else {
		n, all, pairs := 0, 0, []string{}
		for _, r := range st.References {
			if r.Kind != "import" {
				continue
			}
			all += r.ProdImports
			n += r.Unregistered
			pairs = append(pairs, r.UnregisteredPairs...)
			if r.WrongWay {
				n += r.ProdImports
				pairs = append(pairs, fmt.Sprintf("%s -> %s against the layers (%d)", r.From, r.To, r.ProdImports))
			}
		}
		rows = append(rows, ofN(row("S11", "production imports between domains unregistered or against the layers", &n, joinWhy(pairs)), all, "production imports between domains"))
	}
	rows = append(rows, tableUseRow(c))
	// S13-S15 measure how far the domain cut is from the ideal, beside the
	// rows that count errors (m_01M9BXSJZ3: all 0 read as "the design is
	// done"). Whether to recut a domain stays the Owner's; these only show it.
	rows = append(rows, sharedDomainsRow(c), largestShareRow(st), ofN(row("S15", "URL prefixes whose contract routes sit in more than one domain",
		count(c.Measured, len(c.PrefixSpread)), prefixWhy(c.PrefixSpread)), prefixCount(c), "URL prefixes under /api/v1/"))
	rows = append(rows, noAboutRow(c))
	return rows
}

// noAboutRow (S16): domains that have not written what they are (about).
// Writing it is each domain's own (LAW-10 self description); the map only
// counts (m_01M9BYB1SQ).
func noAboutRow(c *Capabilities) CapStandard {
	r := CapStandard{ID: "S16", Title: "domains that have not written what they are (about)"}
	if c.Domains == nil {
		r.Why = "the domain pages were not assembled this round"
		return r
	}
	n, names := 0, []string{}
	for _, d := range c.Domains {
		if d.About == "" {
			n++
			names = append(names, d.ID)
		}
	}
	all := len(c.Domains)
	r.Value, r.Measured, r.Of, r.OfWhat = &n, true, &all, "domains"
	r.Why = joinWhy(names)
	return r
}

// tableUseRow (S12): (domain, table) pairs where a domain's production SQL
// reads or writes a table another domain owns. A read of a base table counts
// too: the base opens its tables through functions, not SQL.
func tableUseRow(c *Capabilities) CapStandard {
	r := CapStandard{ID: "S12", Title: "a domain's SQL on another domain's tables"}
	if c.TableUses == nil {
		r.Why = "the packages' SQL was not read this round"
		return r
	}
	n, all := len(c.TableUses), c.tablePairs
	writes := []string{}
	for _, u := range c.TableUses {
		if len(u.Writes) > 0 {
			writes = append(writes, u.Domain+" writes "+u.Table+" ("+u.Owner+")")
		}
	}
	r.Value, r.Measured, r.Of, r.OfWhat = &n, true, &all, "domain and table pairs in the SQL"
	r.Why = fmt.Sprintf("%d of them write: %s", len(writes), joinWhy(writes))
	return r
}

// sharedDomainsRow (S13): domains more than one line sits; the ideal is one
// owner per domain. A domain split by line_slices still counts: the slices
// say who holds which part, not that the domain has one owner.
func sharedDomainsRow(c *Capabilities) CapStandard {
	r := CapStandard{ID: "S13", Title: "domains more than one line holds"}
	if !c.Measured {
		r.Why = "no scanned table names its domains yet"
		return r
	}
	seats := map[string]map[string]bool{}
	for _, l := range c.Lines {
		for _, d := range l.Domains {
			if seats[d] == nil {
				seats[d] = map[string]bool{}
			}
			seats[d][l.Seat] = true
		}
		for _, sl := range l.Slices { // a slice lent to a line that sits another domain
			if seats[sl.Domain] == nil {
				seats[sl.Domain] = map[string]bool{}
			}
			seats[sl.Domain][l.Seat] = true
		}
	}
	ids := make([]string, 0, len(seats))
	for d := range seats {
		ids = append(ids, d)
	}
	sort.Strings(ids)
	n, names := 0, []string{}
	for _, d := range ids {
		if k := len(seats[d]); k > 1 {
			n++
			names = append(names, fmt.Sprintf("%s %d lines", d, k))
		}
	}
	all := len(ids)
	r.Value, r.Measured, r.Of, r.OfWhat = &n, true, &all, "domains a line holds"
	r.Why = joinWhy(names)
	return r
}

// largestShareRow (S14): the largest domain's share of the placed Go packages,
// in percent; target 33, the share above which shape judges a domain big. S9
// counts the domains past it; this row shows how far past. Domains with no
// Go package here (their code is in the console or another repository) are
// not a spread to close and are left out of the value.
func largestShareRow(st *Status) CapStandard {
	r := CapStandard{ID: "S14", Title: "the largest domain's share of the Go packages, in percent", Target: 33}
	if st == nil || st.Shape == nil || !st.Shape.Measured {
		r.Why = "the domains' shapes were not measured this round"
		return r
	}
	top, id := 0.0, ""
	for _, d := range st.Shape.Domains {
		if d.PackageShare > top {
			top, id = d.PackageShare, d.ID
		}
	}
	pct := percent(top)
	all := st.Shape.Packages
	r.Value, r.Measured, r.Of, r.OfWhat = &pct, true, &all, "Go packages"
	r.Why = fmt.Sprintf("%s %d%%", id, pct)
	return r
}

func percent(share float64) int { return int(math.Round(share * 100)) }

func prefixWhy(ps []CapPrefix) string {
	parts := make([]string, 0, len(ps))
	for _, p := range ps {
		parts = append(parts, fmt.Sprintf("%s %d domains", p.Prefix, len(p.Domains)))
	}
	return joinWhy(parts)
}

// prefixCount is the URL prefixes the contract routes sit under, spread or not.
func prefixCount(c *Capabilities) int {
	pres := map[string]bool{}
	for _, l := range c.Lines {
		for _, r := range l.Routes {
			if pre, ok := apiPrefix(r.Path); ok {
				pres[pre] = true
			}
		}
	}
	for _, p := range c.PrefixSpread {
		pres[p.Prefix] = true
	}
	return len(pres)
}

// keepStandardBest sets each measured row's best from the kept bests and
// keeps them again.
func (s *Scanner) keepStandardBest(rows []CapStandard, now time.Time) {
	bests := map[string]standardBest{}
	if raw, err := s.kept().Read(keptStandardBest); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &bests)
	}
	applyStandardBest(rows, bests, now)
	raw, err := json.Marshal(bests)
	if err != nil {
		return
	}
	if err := s.kept().Write(keptStandardBest, raw); err != nil {
		slog.Warn("catalog: keep the standard's bests", "err", err)
	}
}

func applyStandardBest(rows []CapStandard, bests map[string]standardBest, now time.Time) {
	for i := range rows {
		r := &rows[i]
		b, had := bests[r.ID]
		if r.Measured && (!had || *r.Value < b.Best) {
			b = standardBest{Best: *r.Value, BestAt: now}
			bests[r.ID] = b
			had = true
		}
		if had {
			best, at := b.Best, b.BestAt
			r.Best, r.BestAt = &best, &at
		}
		if r.Measured && r.Value != nil && r.Best != nil && *r.Value > *r.Best {
			r.Why = fmt.Sprintf("stepped back from %d: %s", *r.Best, r.Why)
		}
	}
}
