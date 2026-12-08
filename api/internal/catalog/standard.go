package catalog

import (
	"encoding/json"
	"fmt"
	"log/slog"
	"time"
)

// The structure standard (the map line's judgement, owner_said 4be473e9; the
// list agreed with the SDK map block, m_01M9BPK5F6): each row is one number
// the live structure should bring to its target, and the best it has reached,
// so a step back shows. Record only: no row blocks anything; making one block
// would change a referee rule and goes to the Owner (LAW-9).
const keptStandardBest = "capabilities-standard-best"

// CapStandard is one row. Lower is better for every row today (target 0);
// Best only moves toward Target, BestAt is when it last moved.
type CapStandard struct {
	ID       string     `json:"id"`
	Title    string     `json:"title"`
	Value    *int       `json:"value"`
	Target   int        `json:"target"`
	Best     *int       `json:"best"`
	BestAt   *time.Time `json:"best_at"`
	Measured bool       `json:"measured"`
	Why      string     `json:"why"`
}

type standardBest struct {
	Best   int       `json:"best"`
	BestAt time.Time `json:"best_at"`
}

// standardRows reads each row's value from the capabilities and the status
// computed in the same round (st nil: the status rows are not measured).
func standardRows(c *Capabilities, toolSplits []string, namingFindings *int, st *Status) []CapStandard {
	row := func(id, title string, n *int, why string) CapStandard {
		return CapStandard{ID: id, Title: title, Value: n, Measured: n != nil, Why: why}
	}
	count := func(ok bool, n int) *int {
		if !ok {
			return nil
		}
		return &n
	}
	unused := 0
	for _, l := range c.Lines {
		unused += len(l.Probes.UnusedRoutes)
	}
	g := c.Gaps
	rows := []CapStandard{
		row("S1", "routes the MCP tools call that no domain's contract names", count(g.Unclaimed.Routes.Measured, g.Unclaimed.Routes.Count), "gaps.unclaimed.routes"),
		row("S2", "live MCP tools no domain's contract names", count(g.Unclaimed.Tools.Measured, g.Unclaimed.Tools.Count), "gaps.unclaimed.tools"),
		row("S3", "tools and routes a contract names that the code does not have", count(g.ClaimedAbsent.Tools.Measured || g.ClaimedAbsent.Routes.Measured, g.ClaimedAbsent.Tools.Count+g.ClaimedAbsent.Routes.Count), "gaps.claimed_absent tools + routes"),
		row("S4", "live MCP tools with no route and no judged reason", count(g.NoRoute.Measured, g.NoRoute.Count), "gaps.no_route"),
		row("S5", "MCP tools in another domain's contract than the route they call", count(toolSplits != nil, len(toolSplits)), joinWhy(toolSplits)),
		row("S6", "GET routes with 0 calls in the window and no reason kept", count(c.CallsMeasured, unused), "lines[].probes.unused_routes"),
		row("S7", "naming findings on MCP tools not kept with a reason", namingFindings, "tools.json naming.findings"),
	}
	shapeRow := func(id, title, verdict string) CapStandard {
		if st == nil || st.Shape == nil || !st.Shape.Measured {
			return CapStandard{ID: id, Title: title, Why: "status.shape not measured this round"}
		}
		n, names := 0, []string{}
		for _, d := range st.Shape.Domains {
			if d.Verdict == verdict {
				n++
				names = append(names, d.ID)
			}
		}
		return row(id, title, &n, "status.shape verdict "+verdict+": "+joinWhy(names))
	}
	rows = append(rows, shapeRow("S9", "domains judged big", "big"), shapeRow("S10", "domains judged loose", "loose"))
	if st == nil || st.References == nil {
		rows = append(rows, CapStandard{ID: "S11", Title: "production imports between domains unregistered or against the layers", Why: "the domain graph is not measured this round"})
	} else {
		n := 0
		for _, r := range st.References {
			if r.Kind != "import" {
				continue
			}
			n += r.Unregistered
			if r.WrongWay {
				n += r.ProdImports
			}
		}
		rows = append(rows, row("S11", "production imports between domains unregistered or against the layers", &n, "status.references"))
	}
	rows = append(rows, CapStandard{ID: "S12", Title: "a domain's code reading another domain's tables", Why: "not measured yet: the map's table reading is being built"})
	return rows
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
