package agentthreads

import (
	"strings"
	"testing"
	"time"
)

// 2026-12-04, UI pilot (blocks for a line's progress): skill calls had no record at all; the heartbeat now
// names the skill as "Skill:<name>" and the platform counts stored before_tool beats that do.
func TestCountSkillCountsOnlySkillBeats(t *testing.T) {
	skillMu.Lock()
	skillCalls, skillNames = map[skillKey]int64{}, map[string]bool{}
	skillMu.Unlock()
	countSkill(Beat{Event: BeforeTool, Tool: "Skill:phase-execution", Vendor: "claude"})
	countSkill(Beat{Event: BeforeTool, Tool: "Skill:phase-execution", Vendor: "claude"})
	countSkill(Beat{Event: AfterTool, Tool: "Skill:phase-execution", Vendor: "claude"})
	countSkill(Beat{Event: BeforeTool, Tool: "Skill", Vendor: "claude"})
	countSkill(Beat{Event: BeforeTool, Tool: "Bash", Vendor: "claude"})
	countSkill(Beat{Event: BeforeTool, Tool: "Skill:design:design-critique", Vendor: "someone"})
	var b strings.Builder
	writeSkillCalls(&b)
	out := b.String()
	for _, want := range []string{
		`bifrost_agent_skill_calls_total{skill="phase-execution",vendor="claude"} 2`,
		`bifrost_agent_skill_calls_total{skill="design:design-critique",vendor="other"} 1`,
	} {
		if !strings.Contains(out, want) {
			t.Fatalf("want %s in\n%s", want, out)
		}
	}
	if strings.Count(out, "bifrost_agent_skill_calls_total{") != 2 {
		t.Fatalf("an after_tool beat, a bare Skill or another tool is not a skill call:\n%s", out)
	}
}

// Label bound: past maxSkillLabels names a new name counts as "other" (阳性对照 of the test above's by-name rows).
func TestCountSkillBoundsLabels(t *testing.T) {
	skillMu.Lock()
	skillCalls, skillNames = map[skillKey]int64{}, map[string]bool{}
	for i := 0; i < maxSkillLabels; i++ {
		skillNames[strings.Repeat("x", i+1)] = true
	}
	skillMu.Unlock()
	countSkill(Beat{Event: BeforeTool, Tool: "Skill:one-more", Vendor: "codex"})
	var b strings.Builder
	writeSkillCalls(&b)
	if !strings.Contains(b.String(), `{skill="other",vendor="codex"} 1`) {
		t.Fatalf("a name past the bound must count as other:\n%s", b.String())
	}
}

// The skills list rides the session_start beat beside the hooks: kept per host and vendor, null until reported,
// left as it was when a beat does not carry it, and a list that fails the check is counted, not stored.
func TestApplyHooksKeepsSkills(t *testing.T) {
	var st State
	b := Beat{Host: "h", Vendor: "claude", Thread: "t1", Hooks: []string{"preflight"}}
	st.applyHooks(b, at(t, "2026-12-04T10:00:00Z"))
	if s := st.HookSets["h/claude"]; s.Skills != nil {
		t.Fatalf("an old client's set has no skills: %+v", s)
	}
	b.Skills = []string{"phase-execution", "progress-blocks"}
	st.applyHooks(b, at(t, "2026-12-04T11:00:00Z"))
	b2 := Beat{Host: "h", Vendor: "claude", Thread: "t2", Hooks: []string{"preflight", "doorbell"}}
	st.applyHooks(b2, at(t, "2026-12-04T12:00:00Z"))
	s := st.HookSets["h/claude"]
	if len(s.Skills) != 2 || len(s.Hooks) != 2 {
		t.Fatalf("a beat without skills keeps the last list: %+v", s)
	}
	bad := Beat{Host: "h", Vendor: "claude", Thread: "t3", Skills: []string{"Not Valid"}}
	_ = bad.Validate()
	st.applyHooks(bad, at(t, "2026-12-04T13:00:00Z"))
	if st.SkillsDropped != 1 || len(st.HookSets["h/claude"].Skills) != 2 {
		t.Fatalf("a failing list is counted and not stored: %+v %d", st.HookSets["h/claude"], st.SkillsDropped)
	}
}

func at(t *testing.T, s string) time.Time {
	t.Helper()
	v, err := time.Parse(time.RFC3339, s)
	if err != nil {
		t.Fatal(err)
	}
	return v
}
