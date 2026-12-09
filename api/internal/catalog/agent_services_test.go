package catalog

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// 2026-12-07, the map seat (map card: domains, MCP tools and skills each):
// a contract tool counts for its domain, a live tool no contract names is
// unassigned, a contract tool no server registers is not live; a skill whose
// own directory has a row counts for that row's domain, one only the wide
// harness row covers is unassigned. The control: before any scan nothing is
// measured, and the counts are not 0 by default.
func TestAgentServicesCountsEachDomain(t *testing.T) {
	var domains []contractDomain
	if err := json.Unmarshal([]byte(`[
 {"id":"foundation","contracts":{"commands":[{"kind":"mcp_tool","name":"get_domain"},{"kind":"mcp_tool","name":"get_gone"},{"kind":"action","name":"x"}]}},
 {"id":"station","contracts":{"commands":[{"kind":"mcp_tool","name":"get_seat_card"}]}},
 {"id":"plan","contracts":{}}]`), &domains); err != nil {
		t.Fatal(err)
	}
	empty := (&Scanner{Kept: memKept{}}).agentServices(domains)
	if empty.Totals.MCPMeasured || empty.Totals.SkillsMeasured || len(empty.Notes) != 2 || empty.Totals.Domains != 3 {
		t.Fatalf("before a scan: %+v", empty)
	}

	own := `{"default":{"domains":["foundation"]},"paths":{
 "agent-config/claude":{"domains":["station"]},
 "agent-config/claude/skills/boundary-check":{"domains":["foundation"]},
 "agent-config/claude/skills/shared":{"domains":["plan","station"]}}}`
	src := map[string]string{
		OwnershipPath:               own,
		"mcp/platform/src/index.ts": "reg('get_domain', 'd', {}, f)\nreg('get_seat_card', 's', {}, f)\nreg('get_new', 'n', {}, f)",
	}
	files := []string{OwnershipPath, "mcp/platform/src/index.ts",
		"agent-config/claude/skills/boundary-check/SKILL.md", "agent-config/claude/skills/line-comm/SKILL.md", "agent-config/claude/skills/shared/SKILL.md"}
	tr := Tree{Commit: "c1", Files: files, Read: func(p string) ([]byte, bool, error) { b, ok := src[p]; return []byte(b), ok, nil }}
	s := &Scanner{Kept: memKept{}, Source: func(context.Context, string) (Tree, error) { return tr, nil }}
	if _, err := s.ScanOnce(context.Background(), "infra"); err != nil {
		t.Fatal(err)
	}
	s.keepMCPTools(tr)
	raw, _ := json.Marshal(ServicesManifest{Repo: "infra", Commit: "c1", Claude: HarnessManifest{Skills: claudeSkillNames(files)}})
	_ = s.kept().Write(keptServicesManifest, raw)

	a := s.agentServices(domains)
	if !a.Totals.MCPMeasured || !a.Totals.SkillsMeasured || a.Totals.MCPToolsLive != 3 || a.Totals.MCPToolsRegistered != 3 || a.Totals.Skills != 3 {
		t.Fatalf("totals: %+v notes %v", a.Totals, a.Notes)
	}
	got := map[string]DomainServices{}
	for _, d := range a.Domains {
		got[d.Domain] = d
	}
	if f := got["foundation"]; f.MCPTools != 2 || f.MCPToolsNotLive != 1 || f.Skills != 1 || f.SkillNames[0] != "boundary-check" {
		t.Errorf("foundation: %+v", f)
	}
	if st := got["station"]; st.MCPTools != 1 || st.MCPToolsNotLive != 0 || strings.Join(st.SkillNames, ",") != "shared" {
		t.Errorf("station (line-comm only under the wide row is not station's): %+v", st)
	}
	if p := got["plan"]; p.MCPTools != 0 || p.Skills != 1 {
		t.Errorf("plan (a shared row counts in each): %+v", p)
	}
	if u := a.Unassigned; u.MCPTools != 1 || u.MCPToolNames[0] != "get_new" || u.Skills != 1 || u.SkillNames[0] != "line-comm" {
		t.Errorf("unassigned: %+v", u)
	}

	// a row for the skills directory claims the ones without a row of their
	// own (m_01M9E4QREZ: get_owner said so, this count did not)
	src[OwnershipPath] = strings.Replace(own, `"agent-config/claude":{`, `"agent-config/claude/skills":{"domains":["plan"]},"agent-config/claude":{`, 1)
	tr.Commit = "c2"
	if _, err := s.ScanOnce(context.Background(), "infra"); err != nil {
		t.Fatal(err)
	}
	a = s.agentServices(domains)
	for _, d := range a.Domains {
		got[d.Domain] = d
	}
	if a.Unassigned.Skills != 0 || strings.Join(got["plan"].SkillNames, ",") != "line-comm,shared" || got["foundation"].Skills != 1 {
		t.Errorf("under the skills row: %+v %+v", a.Unassigned, got)
	}
}
