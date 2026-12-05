package catalog

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// 2026-12-05, ZONE-2 s2 (10-cockpit): main's skills set against the ones the
// hosts' Claude sessions report: a skill no host has yet, and one kept on a
// machine only. The controls: before the roster's repository is scanned, and
// with no host reporting, the class is not measured (not 0).
func TestSkillCheck(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	in := StatusInputs{HarnessSkills: func(context.Context) ([]string, bool) {
		return []string{"dense-ui", "local-only", "phase-execution"}, true
	}}
	if c := s.skillCheck(context.Background(), in); c.Measured || !strings.Contains(c.Note, "not been scanned") {
		t.Fatalf("before the manifest: %+v", c)
	}
	raw, _ := json.Marshal(ServicesManifest{Commit: "abc", Claude: HarnessManifest{Skills: []string{"dense-ui", "new-skill", "phase-execution"}}})
	_ = s.kept().Write(keptServicesManifest, raw)
	c := s.skillCheck(context.Background(), in)
	if !c.Measured || c.Class != "skill" || c.Registered != 3 || c.Live != 3 ||
		strings.Join(c.NotLive, ",") != "new-skill" || strings.Join(c.NotRegistered, ",") != "local-only" {
		t.Fatalf("main against the hosts: %+v", c)
	}
	none := StatusInputs{HarnessSkills: func(context.Context) ([]string, bool) { return nil, false }}
	if c := s.skillCheck(context.Background(), none); c.Measured || len(c.NotLive) != 0 {
		t.Fatalf("no host reports: %+v", c)
	}
}
