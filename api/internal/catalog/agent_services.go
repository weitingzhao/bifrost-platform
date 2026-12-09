package catalog

import (
	"encoding/json"
	"sort"
	"strings"
)

// AgentServices is status.agent_services: per domain, the MCP tools its
// contract registers and the Claude skills the map gives it (2026-12-07, the
// map card's ask: how many domains, how many MCP tools and skills each).
//
// An MCP tool belongs to the domain whose contract names it (commands of kind
// mcp_tool); a live tool no contract names is unassigned. A skill belongs to
// the domains of the row of the roster repository's ownership table that
// covers the skills directory or deeper (a row for all skills' text, or one
// skill's own), as get_owner answers; a skill only the wider
// agent-config/claude row covers is unassigned, since that row says who keeps
// the harness. To claim a skill, its domain adds its own path row to
// bifrost-trade-infra's table.
type AgentServices struct {
	Domains    []DomainServices `json:"domains"`
	Unassigned UnassignedAgent  `json:"unassigned"`
	Totals     AgentTotals      `json:"totals"`
	Rule       string           `json:"rule"`
	Notes      []string         `json:"notes"`
}

// DomainServices is one domain's count. MCPToolsNotLive are contract tools no
// MCP server registers; a skill a row shares between domains counts in each.
type DomainServices struct {
	Domain          string   `json:"domain"`
	MCPTools        int      `json:"mcp_tools"`
	MCPToolsNotLive int      `json:"mcp_tools_not_live"`
	Skills          int      `json:"skills"`
	SkillNames      []string `json:"skill_names"`
}

// UnassignedAgent are the live tools in no contract and the skills no row
// of skills covers, with their names.
type UnassignedAgent struct {
	MCPTools     int      `json:"mcp_tools"`
	Skills       int      `json:"skills"`
	MCPToolNames []string `json:"mcp_tool_names"`
	SkillNames   []string `json:"skill_names"`
}

// AgentTotals: Domains is the number of domains in the table; MCPToolsLive the
// tools every MCP server registers, the other repositories' too; Skills the skills on the roster repository's
// main. Measured says whether each source was read this round.
type AgentTotals struct {
	Domains            int  `json:"domains"`
	MCPToolsLive       int  `json:"mcp_tools_live"`
	MCPToolsRegistered int  `json:"mcp_tools_registered"`
	Skills             int  `json:"skills"`
	MCPMeasured        bool `json:"mcp_measured"`
	SkillsMeasured     bool `json:"skills_measured"`
}

const agentServicesRule = "mcp_tools: the domain contract's commands of kind mcp_tool; unassigned: live tools in no contract. skills: the domains of the ownership row covering " + claudeSkillsRoot + " or deeper; unassigned: covered only by a wider row"

func (s *Scanner) agentServices(domains []contractDomain) *AgentServices {
	out := &AgentServices{Domains: []DomainServices{}, Rule: agentServicesRule, Notes: []string{},
		Unassigned: UnassignedAgent{MCPToolNames: []string{}, SkillNames: []string{}}}
	by := map[string]*DomainServices{}
	for _, d := range domains {
		out.Domains = append(out.Domains, DomainServices{Domain: d.ID, SkillNames: []string{}})
	}
	for i := range out.Domains {
		by[out.Domains[i].Domain] = &out.Domains[i]
	}
	out.Totals.Domains = len(domains)

	live, liveOK := s.liveMCPTools()
	if liveOK {
		// The other repositories' tools are live too (m_01M9EAVWSW).
		all := s.outsideTools()
		for name, server := range live {
			all[name] = server
		}
		live = all
	}
	if !liveOK {
		out.Notes = append(out.Notes, "no scan has kept the MCP servers' tools yet: mcp_tools_not_live and unassigned tools not measured")
	}
	contract := map[string]bool{}
	for _, d := range domains {
		for _, cmd := range d.Contracts.Commands {
			if cmd.Kind != "mcp_tool" || cmd.Name == "" || contract[d.ID+"\x00"+cmd.Name] {
				continue
			}
			contract[d.ID+"\x00"+cmd.Name], contract[cmd.Name] = true, true
			by[d.ID].MCPTools++
			if _, ok := live[cmd.Name]; liveOK && !ok {
				by[d.ID].MCPToolsNotLive++
			}
		}
	}
	for d := range contract {
		if !strings.Contains(d, "\x00") {
			out.Totals.MCPToolsRegistered++
		}
	}
	if liveOK {
		out.Totals.MCPMeasured, out.Totals.MCPToolsLive = true, len(live)
		for name := range live {
			if !contract[name] {
				out.Unassigned.MCPToolNames = append(out.Unassigned.MCPToolNames, name)
			}
		}
		sort.Strings(out.Unassigned.MCPToolNames)
		out.Unassigned.MCPTools = len(out.Unassigned.MCPToolNames)
	}

	m := s.servicesManifest()
	if m == nil {
		out.Notes = append(out.Notes, "the roster's repository has not been scanned yet: skills not measured")
		return out
	}
	owner, err := s.OwnerLookup(m.Repo)
	if err != nil {
		out.Notes = append(out.Notes, "the roster repository's owners do not read: skills not measured")
		return out
	}
	out.Totals.SkillsMeasured, out.Totals.Skills = true, len(m.Claude.Skills)
	for _, name := range m.Claude.Skills {
		o := owner(claudeSkillsRoot + name + "/SKILL.md")
		row, _ := strings.CutPrefix(o.By, "path ")
		if !o.Perceived || !strings.HasPrefix(row+"/", claudeSkillsRoot) || len(o.Domains) == 0 {
			out.Unassigned.SkillNames = append(out.Unassigned.SkillNames, name)
			continue
		}
		for _, d := range o.Domains {
			ds, ok := by[d]
			if !ok {
				out.Notes = append(out.Notes, "skill "+name+" is claimed for "+d+", a domain the table does not hold")
				continue
			}
			ds.Skills++
			ds.SkillNames = append(ds.SkillNames, name)
		}
	}
	out.Unassigned.Skills = len(out.Unassigned.SkillNames)
	return out
}

// liveMCPTools are the kept tools of the MCP servers, name to server.
func (s *Scanner) liveMCPTools() (map[string]string, bool) {
	raw, err := s.kept().Read(keptMCPTools)
	if err != nil || raw == nil {
		return nil, false
	}
	var k keptTools
	if json.Unmarshal(raw, &k) != nil {
		return nil, false
	}
	return k.Tools, true
}
