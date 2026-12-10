package catalog

import (
	"encoding/json"
	"log/slog"
	"time"
)

// GoodOf is how many of a set are as they should be.
type GoodOf struct {
	Good int `json:"good"`
	Of   int `json:"of"`
}

// ProgressPoint is one kept day's score of the map's cards (DailyPoint), apart
// from the rest of the day so a card reads a small part (m_01M9E5KAA5). A
// score nil was not measured that day.
type ProgressPoint struct {
	Date string `json:"date"`
	// DomainsGood: the domains whose overall light is good, of all.
	DomainsGood *GoodOf `json:"domains_good"`
	// OnMap: the files of the table's repository on the map, of all.
	OnMap *GoodOf `json:"on_map"`
	// Reviewed: the entries off the map somebody reviewed, of all.
	Reviewed *GoodOf `json:"reviewed"`
	// DomainTests: the tests passed, of those judged (DomainTest).
	DomainTests *GoodOf `json:"domain_tests"`
	// ClassesMatch: the classes with no difference, of those measured.
	ClassesMatch *GoodOf `json:"classes_match"`
	// McpTools: the MCP tools running that a contract names, of all running.
	McpTools *GoodOf `json:"mcp_tools"`
	// Inventory: the things on the map in every place measured, of all there.
	Inventory *GoodOf `json:"inventory"`
	// KeptUp: the day's longest wait of a new main commit to be on the map
	// (DailyPoint.MaxLagSeconds); absent on the days before lag_rule 2.
	KeptUp *KeptUp `json:"kept_up,omitempty"`
}

// KeptUp is a day's longest wait and how many new commits it is of: with
// Seen 0 there was nothing to wait for.
type KeptUp struct {
	Seconds int64 `json:"seconds"`
	Seen    int   `json:"seen"`
}

// score sets p's scores from this round's status.
func (s *Scanner) score(p *ProgressPoint, st *Status, domains []CapDomainSense) {
	p.DomainTests, p.ClassesMatch = domainTestsScore(domains), classesScore(st.Checks)
	p.McpTools, p.Inventory = mcpToolsScore(st.Checks), inventoryScore(st.Inventory)
	if len(st.Domains) > 0 {
		g := GoodOf{Of: len(st.Domains)}
		for _, d := range st.Domains {
			if d.Overall == Good {
				g.Good++
			}
		}
		p.DomainsGood = &g
	}
	k, ok := s.keptSections()
	if !ok {
		return
	}
	if pool, _ := s.Last(k.Repo); pool != nil && pool.Measured {
		p.OnMap = &GoodOf{Good: pool.OnMap, Of: pool.Total}
		p.Reviewed = &GoodOf{Good: len(pool.Entries) - pool.Unreviewed, Of: len(pool.Entries)}
	}
}

// domainTestsScore is nil when no test was judged.
func domainTestsScore(domains []CapDomainSense) *GoodOf {
	g := GoodOf{}
	for _, d := range domains {
		for _, t := range d.Tests {
			if t.Met != nil {
				g.Of++
				g.Good += boolInt(*t.Met)
			}
		}
	}
	if g.Of == 0 {
		return nil
	}
	return &g
}

// classesScore is nil when no class was measured.
func classesScore(checks []ClassCheck) *GoodOf {
	g := GoodOf{}
	for _, c := range checks {
		if c.Measured {
			g.Of++
			g.Good += boolInt(len(c.NotRegistered)+len(c.NotLive)+len(c.Problems) == 0)
		}
	}
	if g.Of == 0 {
		return nil
	}
	return &g
}

// mcpToolsScore is nil when the tools were not measured.
func mcpToolsScore(checks []ClassCheck) *GoodOf {
	for _, c := range checks {
		if c.Class == "mcp-tool" && c.Measured && c.Live > 0 {
			return &GoodOf{Good: c.Live - len(c.NotRegistered), Of: c.Live}
		}
	}
	return nil
}

// inventoryScore sums the places measured; nil when none was.
func inventoryScore(places []RepoCount) *GoodOf {
	g := GoodOf{}
	for _, c := range places {
		if c.Measured {
			g.Good += c.OnMap
			g.Of += c.Total
		}
	}
	if g.Of == 0 {
		return nil
	}
	return &g
}

// progressOf is the kept days that have a score, oldest first; never nil.
func progressOf(days []DailyPoint) []ProgressPoint {
	out := []ProgressPoint{}
	for _, d := range days {
		if d.Score != nil {
			out = append(out, *d.Score)
		}
	}
	return out
}

const keptShort = "short-workloads"

// settleFor is how long a workload has been seen short of replicas before an
// alive light counts it: a restart seen by one scan round is over by the
// next, a fault is still there. A release restarts the clock: the workers
// scan as they start, so two releases minutes apart are each seen at the
// moment their own replica is not ready yet.
const settleFor = Every / 2

// settling returns health with the workloads first seen short less than
// settleFor ago, and those mid-release, marked Settling, and keeps when each short one was first seen.
func (s *Scanner) settling(health map[string]Health) map[string]Health {
	since := map[string]time.Time{}
	if raw, err := s.kept().Read(keptShort); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &since)
	}
	now, next, out := s.now(), map[string]time.Time{}, make(map[string]Health, len(health))
	for key, h := range health {
		if h.Judged && h.Ready < h.Desired {
			at, ok := since[key]
			if !ok || h.Rolling {
				at = now
			}
			next[key] = at
			h.Settling = now.Sub(at) < settleFor
		}
		out[key] = h
	}
	if raw, err := json.Marshal(next); err == nil {
		if err := s.kept().Write(keptShort, raw); err != nil {
			slog.Warn("catalog: keep the workloads short of replicas", "err", err)
		}
	}
	return out
}
