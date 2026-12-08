package mcp

import (
	_ "embed"
	"encoding/json"
	"log/slog"
	"strings"
	"time"
)

const (
	ServerName    = "mcp-server-platform"
	ServerVersion = "0.1.0"
)

// ValidCapabilities is the closed set of functional domains for MCP tools.
var ValidCapabilities = map[string]struct{}{
	"meta":     {},
	"mission":  {},
	"cluster":  {},
	"gitops":   {},
	"delivery": {},
	"stack":    {},
	"release":  {},
	"agent":    {},
}

var ValidFunctions = map[string]struct{}{
	"discover":  {},
	"observe":   {},
	"verify":    {},
	"provision": {},
	"operate":   {},
	"deliver":   {},
	"govern":    {},
	"release":   {},
}

// ValidOwnerRoles are Apollo fleet roles (teams), not Console modules —
// Mission Control is a module surface, so it is intentionally absent here.
var ValidOwnerRoles = map[string]struct{}{
	"rocket":         {},
	"satellite":      {},
	"engineer":       {},
	"ground_systems": {},
	"subcontractors": {},
}

// capabilityFor derives a functional domain from tool name + API route.
// Delivery-batch labels stay in Phase; Capability is what Governance surfaces.
func capabilityFor(name, route string) string {
	if strings.HasPrefix(name, "platform_mcp_") || strings.HasPrefix(route, "/api/v1/mcp") {
		return "meta"
	}
	switch {
	case strings.HasPrefix(route, "/api/v1/matrix"),
		strings.HasPrefix(route, "/api/v1/mission"),
		strings.HasPrefix(route, "/api/v1/environments"),
		strings.HasPrefix(route, "/api/v1/context"),
		strings.HasPrefix(route, "/api/v1/auth"),
		strings.HasPrefix(route, "/api/v1/audit"):
		return "mission"
	case strings.HasPrefix(route, "/api/v1/cluster"):
		return "cluster"
	case strings.HasPrefix(route, "/api/v1/gitops"):
		return "gitops"
	case strings.HasPrefix(route, "/api/v1/delivery"),
		strings.HasPrefix(route, "/api/v1/lineage"):
		return "delivery"
	case strings.HasPrefix(route, "/api/v1/stack"):
		return "stack"
	case strings.HasPrefix(route, "/api/v1/promote"):
		return "release"
	case strings.HasPrefix(route, "/api/v1/agent"),
		strings.HasPrefix(route, "/api/v1/remediation"),
		strings.HasPrefix(route, "/api/v1/operate"),
		strings.HasPrefix(route, "/api/v1/checklist"),
		strings.HasPrefix(route, "/api/v1/dev-sessions"):
		return "agent"
	default:
		if route == "" {
			return "meta"
		}
		return "mission"
	}
}

// functionFor classifies what the tool does, independently of where it operates. Past the name prefixes, the
// tool's level decides (read observes, anything else operates): a tool whose handler calls no route carries no
// method, and send_message or write_memory were counted as observe (MCP line review 2026-12-07). With no level,
// the method decides as before.
func functionFor(name, method, level string) string {
	switch {
	case strings.HasPrefix(name, "verify_"):
		return "verify"
	case strings.HasPrefix(name, "get_"),
		strings.HasPrefix(name, "list_"),
		name == "platform_mcp_health":
		return "observe"
	case strings.HasPrefix(name, "ensure_"),
		strings.HasPrefix(name, "join_"),
		strings.HasPrefix(name, "wake_"),
		strings.HasPrefix(name, "stack_install_"),
		strings.HasPrefix(name, "stack_upgrade_"):
		return "provision"
	case strings.Contains(name, "release_gate"),
		strings.HasPrefix(name, "sign_tier_"):
		return "release"
	case strings.HasPrefix(name, "gitops_"),
		strings.HasPrefix(name, "start_pipeline_"),
		strings.HasPrefix(name, "delete_pipeline_"):
		return "deliver"
	case strings.HasPrefix(name, "report_"),
		strings.HasPrefix(name, "submit_"),
		strings.HasPrefix(name, "approve_"),
		strings.HasPrefix(name, "reject_"),
		strings.HasPrefix(name, "record_"),
		strings.HasPrefix(name, "close_"),
		strings.HasPrefix(name, "dismiss_"):
		return "govern"
	default:
		switch {
		case level == "read":
			return "observe"
		case level != "":
			return "operate"
		case method == "GET" || method == "":
			return "observe"
		}
		return "operate"
	}
}

// ownerRoleFor identifies the Apollo fleet role (team) primarily served by
// the tool. Mission Control is a Console module, not a role, so mission
// intelligence tools map to the fleet team whose asset they inspect.
// Authorization remains in Role/Level (viewer/operator/admin).
func ownerRoleFor(capability, route string) string {
	switch capability {
	case "meta":
		return "engineer"
	case "mission":
		// Trade-environment probes serve the Satellite team; platform
		// spine/auth/audit serve the Rocket (Ops Platform) team.
		switch {
		case strings.HasPrefix(route, "/api/v1/matrix"),
			strings.HasPrefix(route, "/api/v1/mission"),
			strings.HasPrefix(route, "/api/v1/environments"):
			return "satellite"
		default:
			return "rocket"
		}
	case "cluster":
		return "ground_systems"
	case "gitops", "delivery", "stack", "release":
		return "rocket"
	case "agent":
		return "engineer"
	default:
		return "rocket"
	}
}

func tool(name, desc, level, method, route, role, phase string, implemented bool) ToolView {
	capability := capabilityFor(name, route)
	return ToolView{
		Name:        name,
		Description: desc,
		Level:       level,
		Method:      method,
		Route:       route,
		Role:        role,
		Phase:       phase,
		Capability:  capability,
		Function:    functionFor(name, method, level),
		OwnerRole:   ownerRoleFor(capability, route),
		Implemented: implemented,
	}
}

//go:embed tools.json
var toolsJSON []byte

// structureTool is a tool as tools.json holds it: its structure only (TD-612); the text is LoadToolText's.
type structureTool struct {
	Name   string  `json:"name"`
	Level  *string `json:"level"`
	Method *string `json:"method"`
	Route  *string `json:"route"`
	Role   *string `json:"role"`
	Phase  *string `json:"phase"`
}

func structureTools() []structureTool {
	var doc struct {
		Tools []structureTool `json:"tools"`
	}
	if err := json.Unmarshal(toolsJSON, &doc); err != nil {
		slog.Warn("mcp: tools.json does not parse; the tool directory is empty", "err", err)
		return nil
	}
	return doc.Tools
}

// Catalog is every tool the platform MCP server registers: the structure from tools.json (written by npm run
// gen:tools in mcp/platform from the registrations; its test keeps it current), the description from the
// registrations themselves (LoadToolText). A field the registration does not carry is empty: no level, method,
// route or description is guessed. Every listed tool is registered, so Implemented is true for all.
func Catalog() []ToolView {
	tools, _ := catalogWithSource()
	return tools
}

// Structure is Catalog without descriptions: for callers that need only names, levels, methods and routes, so
// they never load the text (a checkout run dumps it with node).
func Structure() []ToolView {
	return catalogFrom(nil)
}

func catalogWithSource() ([]ToolView, string) {
	text, source := LoadToolText()
	return catalogFrom(text), source
}

func catalogFrom(text map[string]ToolText) []ToolView {
	s := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	st := structureTools()
	out := make([]ToolView, 0, len(st))
	for _, t := range st {
		out = append(out, tool(t.Name, text[t.Name].Description, s(t.Level), s(t.Method), s(t.Route), s(t.Role), s(t.Phase), true))
	}
	return out
}

func ToolsResponseNow() ToolsResponse {
	tools, source := catalogWithSource()
	impl := 0
	for _, t := range tools {
		if t.Implemented {
			impl++
		}
	}
	return ToolsResponse{
		ServerName:       ServerName,
		ServerVersion:    ServerVersion,
		ContractVersion:  "2026-07-21",
		Tools:            tools,
		ImplementedCount: impl,
		TextSource:       source,
		GeneratedAt:      time.Now().UTC(),
	}
}

// ToolNames is every tool name in the catalog; platform-api counts MCP calls by these names (httpmetrics).
// Names are structure, so this never loads the text.
func ToolNames() []string {
	tools := structureTools()
	out := make([]string, len(tools))
	for i, t := range tools {
		out[i] = t.Name
	}
	return out
}
