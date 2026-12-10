package catalog

import (
	"encoding/json"
	"log/slog"
	"path"
	"regexp"
	"sort"
	"strings"
)

// Counts read from what the platform's own register leaves out, so a class
// is measured against what there is, not what it lists (m_01M9E820V0).

// pythonToolCall finds a tool's registration in a Python MCP server:
// @mcp.tool(name="…", …) or @mcp.tool("…").
var pythonToolCall = regexp.MustCompile(`(?m)^\s*@\w+\.tool\(\s*(?:name\s*=\s*)?["']([A-Za-z][\w.\-]*)["']`)

func keptOutsideTools(repo string) string { return "mcp-tools-" + repo }

// keepOutsideTools keeps the MCP tools a repository other than the
// platform's registers in Python, under an mcp directory, tests left out. A
// file not read keeps nothing new.
func (s *Scanner) keepOutsideTools(repo string, t Tree) {
	k := keptTools{Commit: t.Commit, Tools: map[string]string{}}
	for _, f := range t.Files {
		if !strings.HasSuffix(f, ".py") || !strings.Contains("/"+f, "/mcp/") || strings.Contains("/"+f, "/tests/") {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil {
			slog.Warn("catalog: mcp tools not kept, a file not read", "repo", repo, "file", f, "err", err)
			return
		}
		if !ok {
			continue
		}
		for _, m := range pythonToolCall.FindAllSubmatch(raw, -1) {
			k.Tools[string(m[1])] = repo
		}
	}
	if len(k.Tools) == 0 {
		if raw, err := s.kept().Read(keptOutsideTools(repo)); err != nil || raw == nil {
			return // none, and none before
		}
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptOutsideTools(repo), out); err != nil {
			slog.Warn("catalog: keep mcp tools", "repo", repo, "err", err)
		}
	}
}

// outsideTools are the kept tools of the other repositories, name to
// repository.
func (s *Scanner) outsideTools() map[string]string {
	out := map[string]string{}
	for _, repo := range s.repoNames() {
		raw, err := s.kept().Read(keptOutsideTools(repo))
		var k keptTools
		if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
			continue
		}
		for name, r := range k.Tools {
			out[name] = r
		}
	}
	return out
}

const keptHeldRoutes = "routes-unregistered"

var heldRoute = regexp.MustCompile(`(?m)^\s*"([A-Z]+ /[^"]*)",`)

// keepHeldRoutes keeps the routes the platform serves that no contract
// names, as the server's test baseline lists them: that test fails when the
// list and the router differ. A file holds one domain's, which its name says.
func (s *Scanner) keepHeldRoutes(t Tree) {
	routes, read := map[string]string{}, false
	for _, f := range t.Files {
		dir, base := path.Split(f)
		if dir != "api/internal/server/" || !strings.HasPrefix(base, "routes_unregistered_") || !strings.HasSuffix(base, "_test.go") {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil || !ok {
			return
		}
		read = true
		for _, m := range heldRoute.FindAllSubmatch(raw, -1) {
			routes[string(m[1])] = strings.TrimSuffix(strings.TrimPrefix(base, "routes_unregistered_"), "_test.go")
		}
	}
	// With no such file the list is empty only where the server is: another
	// tree says nothing.
	if !read && !hasDir(t.Files, "api/internal/server/") {
		return
	}
	if out, err := json.Marshal(routes); err == nil {
		if err := s.kept().Write(keptHeldRoutes, out); err != nil {
			slog.Warn("catalog: keep the unregistered routes", "err", err)
		}
	}
}

func hasDir(files []string, dir string) bool {
	for _, f := range files {
		if strings.HasPrefix(f, dir) {
			return true
		}
	}
	return false
}

// heldRoutes are the kept routes, each with the domain that serves it; nil
// when no scan has kept them.
func (s *Scanner) heldRoutes() map[string]string {
	raw, err := s.kept().Read(keptHeldRoutes)
	var out map[string]string
	if err != nil || raw == nil || json.Unmarshal(raw, &out) != nil {
		return nil
	}
	return out
}

// heldRoutesRow (S20): routes served that no domain's contract names.
func heldRoutesRow(held map[string]string, contractRoutes int) CapStandard {
	r := CapStandard{ID: "S20", Title: "routes the platform serves that no domain's contract names"}
	if held == nil {
		r.Why = "no scan has kept the server's list yet"
		return r
	}
	n, all := len(held), contractRoutes+len(held)
	names := make([]string, 0, n)
	r.ByDomain = map[string]int{}
	for route, domain := range held {
		names = append(names, route)
		r.ByDomain[domain]++
	}
	sort.Strings(names)
	r.Value, r.Measured, r.Of, r.OfWhat, r.Why = &n, true, &all, "routes served", joinWhy(names)
	return r
}
