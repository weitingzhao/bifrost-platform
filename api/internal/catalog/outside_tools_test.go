package catalog

import (
	"reflect"
	"strings"
	"testing"
)

// m_01M9E820V0: 171 of 171 tools while Research's 58 were in no count, and
// 31 routes the server's own test lists as unregistered.
func TestWhatTheRegisterLeavesOutIsCounted(t *testing.T) {
	files := map[string]string{
		"src/r/mcp/tools/a.py":                              "    @mcp.tool(\n        name=\"research.a.one\",\n    @mcp.tool(\"research.a.two\")\n",
		"src/r/mcp/tests/a.py":                              "@mcp.tool(\"research.a.fake\")\n",
		"src/r/engine.py":                                   "@mcp.tool(\"research.a.other\")\n",
		"api/internal/server/x.go":                          "",
		"api/internal/server/routes_unregistered_a_test.go": "var _ = heldUnregistered(\n\t\"GET /api/v1/b\",\n\t\"GET /api/v1/a/{id}\",\n)\n",
	}
	tree := Tree{Commit: "c", Read: func(p string) ([]byte, bool, error) { b, ok := files[p]; return []byte(b), ok, nil }}
	for f := range files {
		tree.Files = append(tree.Files, f)
	}
	s := &Scanner{Kept: memKept{}}
	_ = s.kept().Write(keptRepos, []byte(`["research"]`))
	s.keepOutsideTools("research", tree)
	if got := s.outsideTools(); !reflect.DeepEqual(got, map[string]string{"research.a.one": "research", "research.a.two": "research"}) {
		t.Errorf("%v", got)
	}
	_ = s.kept().Write(keptMCPTools, []byte(`{"tools":{"get_x":"platform"}}`))
	if a := s.agentServices(nil); a.Totals.MCPToolsLive != 3 || a.Unassigned.MCPTools != 3 {
		t.Errorf("the agents' services leave them out: %+v", a)
	}
	if r := heldRoutesRow(s.heldRoutes(), 5); r.Measured {
		t.Errorf("not kept yet: %+v", r)
	}
	s.keepHeldRoutes(tree)
	if r := heldRoutesRow(s.heldRoutes(), 5); *r.Value != 2 || *r.Of != 7 || !strings.HasPrefix(r.Why, "GET /api/v1/a/{id}; ") || r.ByDomain["a"] != 2 {
		t.Errorf("%+v", r)
	}
}
