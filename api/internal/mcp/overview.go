package mcp

import (
	"encoding/json"
	"net/http"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
)

// Overview is GET /api/v1/mcp/overview: what the platform MCP offers agents, computed from tools.json (written
// from the MCP registrations by npm run gen:tools) and the registrations' own text (LoadToolText: description,
// parameters, consequence note; TD-612). Servers and tools as registered; redundancy is a tool in two
// or more focus slices or bridges (the full server plus its own slice is by design); naming lists tool names that
// are not verb_noun and concepts that go by more than one parameter name. Usage and coverage are not joined yet:
// null with the reason, never a default.
type Overview struct {
	GeneratedAt        time.Time         `json:"generated_at"`
	Rules              OverviewRules     `json:"rules"`
	Source             map[string]string `json:"source"`
	Servers            []OverviewServer  `json:"servers"`
	Redundancy         []Redundant       `json:"redundancy"`
	Naming             Naming            `json:"naming"`
	Tools              []OverviewTool    `json:"tools"`
	Coverage           any               `json:"coverage"`
	CoverageUnmeasured string            `json:"coverage_unmeasured,omitempty"`
	Sessions           OverviewSessions  `json:"sessions"`
}

// OverviewSessions is which MCP code the sessions that called the platform in the last day run, as their
// MCP servers say (httpmetrics.MCPSession): current is behind 0, behind is more, unknown is a server that
// could not count. Kept in memory since the platform started.
type OverviewSessions struct {
	Rule    string                   `json:"rule"`
	Since   time.Time                `json:"since"`
	Current int                      `json:"current"`
	Behind  int                      `json:"behind"`
	Unknown int                      `json:"unknown"`
	Items   []httpmetrics.MCPSession `json:"items"`
}

const sessionsRule = "behind: commits that changed mcp/platform/src between the commit a session's MCP server started from and the origin/main its checkout last fetched; 0 is current"

// SessionsOverview sums the sessions a platform saw.
func SessionsOverview(items []httpmetrics.MCPSession, since time.Time) OverviewSessions {
	o := OverviewSessions{Rule: sessionsRule, Since: since, Items: items}
	if o.Items == nil {
		o.Items = []httpmetrics.MCPSession{}
	}
	for _, it := range o.Items {
		switch {
		case it.Behind == nil:
			o.Unknown++
		case *it.Behind == 0:
			o.Current++
		default:
			o.Behind++
		}
	}
	return o
}

type OverviewRules struct {
	Redundancy            string   `json:"redundancy"`
	RedundancyExempt      []Exempt `json:"redundancy_exempt"`
	CoverageDegradedBelow float64  `json:"coverage_degraded_below"`
	Naming                string   `json:"naming"`
}

type Exempt struct {
	Tool string `json:"tool"`
	Why  string `json:"why"`
}

type OverviewServer struct {
	Name      string   `json:"name"`
	Focus     *string  `json:"focus"`
	Role      string   `json:"role"`
	ToolCount int      `json:"tool_count"`
	Tools     []string `json:"tools"`
}

type Redundant struct {
	Tool    string   `json:"tool"`
	Servers []string `json:"servers"`
}

type Naming struct {
	NonconformingTools []NamingIssue  `json:"nonconforming_tools"`
	ParamConcepts      []ParamConcept `json:"param_concepts"`
}

type NamingIssue struct {
	Tool string `json:"tool"`
	Why  string `json:"why"`
}

type ParamConcept struct {
	Concept string         `json:"concept"`
	Names   map[string]int `json:"names"`
}

// OverviewTool is one tool. Description, ConsequenceNote and Params come from the tool text; without it
// they are empty and null, and Source["text"] says why.
type OverviewTool struct {
	Name              string   `json:"name"`
	Description       string   `json:"description"`
	Servers           []string `json:"servers"`
	Level             *string  `json:"level"`
	Method            *string  `json:"method"`
	Route             *string  `json:"route"`
	ConsequenceNote   *bool    `json:"consequence_note"`
	Params            []string `json:"params"`
	Calls7d           any      `json:"calls_7d"`
	Calls7dUnmeasured string   `json:"calls_7d_unmeasured,omitempty"`
}

var redundancyExempt = []Exempt{{Tool: "platform_mcp_health", Why: "each server's own health probe"}}

// verbs a tool name may start with; anything else reads as noun first.
var toolVerbs = map[string]bool{
	"get": true, "list": true, "find": true, "search": true, "read": true, "wait": true, "verify": true, "check": true, "judge": true,
	"put": true, "write": true, "send": true, "ack": true, "record": true, "report": true, "register": true, "request": true,
	"propose": true, "post": true, "mark": true, "maintain": true, "hold": true, "release": true, "withdraw": true, "ask": true,
	"start": true, "run": true, "trigger": true, "create": true, "delete": true, "apply": true, "plan": true, "scale": true,
	"rollout": true, "cordon": true, "uncordon": true, "drain": true, "label": true, "wake": true, "poweroff": true, "repair": true,
	"ensure": true, "restart": true, "query": true,
	"whoami": true, // the conventional name
}

// concepts that should go by one parameter name; each lists the names seen for it.
var paramConcepts = []struct {
	concept string
	names   []string
}{
	{"pipeline run", []string{"name", "run", "run_id", "pipeline_run"}},
	{"commit", []string{"commit", "revision", "sha"}},
	{"query text", []string{"query", "promql", "q"}},
}

var bareRe = regexp.MustCompile(`^[a-z]+(_[a-z0-9]+)*$`)

type dumpDoc struct {
	Servers []struct {
		Name  string   `json:"name"`
		Focus *string  `json:"focus"`
		Role  string   `json:"role"`
		Tools []string `json:"tools"`
	} `json:"servers"`
	Tools []structureTool `json:"tools"`
}

// BuildOverview computes the overview from a tools.json document and the tool text by name (textSource says
// where that came from, or why it is empty).
func BuildOverview(raw []byte, text map[string]ToolText, textSource string, now time.Time) (Overview, error) {
	var doc dumpDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return Overview{}, err
	}
	o := Overview{
		GeneratedAt: now,
		Rules: OverviewRules{
			Redundancy:            "same tool in 2+ focus slices or bridges (the full server plus its own slice is by design)",
			RedundancyExempt:      redundancyExempt,
			CoverageDegradedBelow: 0.5,
			Naming:                "tool names verb_noun; one parameter name per concept",
		},
		Source:             map[string]string{"tools": "api/internal/mcp/tools.json (npm run gen:tools)", "text": textSource},
		Coverage:           nil,
		CoverageUnmeasured: "not joined yet: domain-ownership.json agent routes against MCP routes",
	}
	in := map[string][]string{}
	for _, s := range doc.Servers {
		o.Servers = append(o.Servers, OverviewServer{Name: s.Name, Focus: s.Focus, Role: s.Role, ToolCount: len(s.Tools), Tools: s.Tools})
		for _, t := range s.Tools {
			in[t] = append(in[t], s.Name)
		}
	}
	exempt := map[string]bool{}
	for _, e := range redundancyExempt {
		exempt[e.Tool] = true
	}
	counts := map[string]map[string]int{}
	for _, t := range doc.Tools {
		servers := in[t.Name]
		sort.Strings(servers)
		ot := OverviewTool{Name: t.Name, Servers: servers, Level: t.Level, Method: t.Method, Route: t.Route, Calls7d: nil,
			Calls7dUnmeasured: "not joined yet: mcp_tool_calls in GET /api/v1/readings/evaluation"}
		if tt, ok := text[t.Name]; ok {
			note := tt.ConsequenceNote
			ot.Description, ot.ConsequenceNote, ot.Params = tt.Description, &note, tt.Params
		}
		o.Tools = append(o.Tools, ot)
		var slices []string
		for _, s := range servers {
			if s != "bifrost-platform" {
				slices = append(slices, s)
			}
		}
		if len(slices) >= 2 && !exempt[t.Name] {
			o.Redundancy = append(o.Redundancy, Redundant{Tool: t.Name, Servers: servers})
		}
		first := t.Name
		for i, c := range t.Name {
			if c == '_' {
				first = t.Name[:i]
				break
			}
		}
		if !bareRe.MatchString(t.Name) {
			o.Naming.NonconformingTools = append(o.Naming.NonconformingTools, NamingIssue{Tool: t.Name, Why: "not lower_snake_case"})
		} else if !toolVerbs[first] {
			o.Naming.NonconformingTools = append(o.Naming.NonconformingTools, NamingIssue{Tool: t.Name, Why: "does not start with a verb (" + first + ")"})
		}
		for _, p := range ot.Params {
			for _, pc := range paramConcepts {
				for _, n := range pc.names {
					if p == n {
						if counts[pc.concept] == nil {
							counts[pc.concept] = map[string]int{}
						}
						counts[pc.concept][p]++
					}
				}
			}
		}
	}
	for _, pc := range paramConcepts {
		if len(counts[pc.concept]) > 1 {
			o.Naming.ParamConcepts = append(o.Naming.ParamConcepts, ParamConcept{Concept: pc.concept, Names: counts[pc.concept]})
		}
	}
	sort.Slice(o.Tools, func(i, j int) bool { return o.Tools[i].Name < o.Tools[j].Name })
	return o, nil
}

// HandleOverview serves GET /api/v1/mcp/overview.
func (h *Handler) HandleOverview(w http.ResponseWriter, _ *http.Request) {
	text, source := LoadToolText()
	if strings.HasPrefix(source, MismatchPrefix) {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "MCP tool text " + source})
		return
	}
	o, err := BuildOverview(toolsJSON, text, source, time.Now().UTC())
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "tools.json does not parse: " + err.Error()})
		return
	}
	var seen []httpmetrics.MCPSession
	if h.Sessions != nil {
		seen = h.Sessions()
	}
	o.Sessions = SessionsOverview(seen, h.Started)
	writeJSON(w, http.StatusOK, o)
}
