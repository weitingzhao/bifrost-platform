package mcp

import (
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
)

// Overview is GET /api/v1/mcp/overview: what the platform MCP offers agents, computed from tools.json (written
// from the MCP registrations by npm run gen:tools) and the registrations' own text (LoadToolText: description,
// parameters, consequence note; TD-612). Servers and tools as registered; naming_probes is tools.json's naming
// section as gen:tools judged it against mcp/platform/naming.json (the one home of the naming rules, LANE-MCPTIDY,
// bifrost-platform@b966913d5), passed on unchanged so this view and the generator never disagree; naming lists
// concepts that go by more than one parameter name. Usage and coverage are not joined yet:
// null with the reason, never a default.
type Overview struct {
	GeneratedAt        time.Time         `json:"generated_at"`
	Rules              OverviewRules     `json:"rules"`
	Source             map[string]string `json:"source"`
	Servers            []OverviewServer  `json:"servers"`
	NamingProbes       json.RawMessage   `json:"naming_probes"`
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
	CoverageDegradedBelow float64 `json:"coverage_degraded_below"`
	Naming                string  `json:"naming"`
}

type OverviewServer struct {
	Name      string   `json:"name"`
	Focus     *string  `json:"focus"`
	Role      string   `json:"role"`
	ToolCount int      `json:"tool_count"`
	Tools     []string `json:"tools"`
}

type Naming struct {
	ParamConcepts []ParamConcept `json:"param_concepts"`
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

// concepts that should go by one parameter name; each lists the names seen for it.
var paramConcepts = []struct {
	concept string
	names   []string
}{
	{"pipeline run", []string{"name", "run", "run_id", "pipeline_run"}},
	{"commit", []string{"commit", "revision", "sha"}},
	{"query text", []string{"query", "promql", "q"}},
}

type dumpDoc struct {
	Servers []struct {
		Name  string   `json:"name"`
		Focus *string  `json:"focus"`
		Role  string   `json:"role"`
		Tools []string `json:"tools"`
	} `json:"servers"`
	Tools  []structureTool `json:"tools"`
	Naming json.RawMessage `json:"naming"`
}

// BuildOverview computes the overview from a tools.json document and the tool text by name (textSource says
// where that came from, or why it is empty).
func BuildOverview(raw []byte, text map[string]ToolText, textSource string, now time.Time) (Overview, error) {
	var doc dumpDoc
	if err := json.Unmarshal(raw, &doc); err != nil {
		return Overview{}, err
	}
	if len(doc.Naming) == 0 {
		doc.Naming = json.RawMessage("null")
	}
	o := Overview{
		GeneratedAt: now,
		Rules: OverviewRules{
			CoverageDegradedBelow: 0.5,
			Naming:                "naming_probes: mcp/platform/naming.json as judged by gen:tools; naming.param_concepts: one parameter name per concept",
		},
		NamingProbes:       doc.Naming,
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
