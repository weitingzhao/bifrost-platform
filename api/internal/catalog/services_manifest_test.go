package catalog

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-12-04, brief services-current: whether a hook or skill has reached each session, and how long it took,
// read "not measured" because nothing held main's lists or when a name landed. The digest must equal the
// heartbeat's and scripts/station/manifest.py's (sha256 of the JSON [hooks, skills], 16 hex).

func manifestScanner(t *testing.T) *Scanner {
	t.Helper()
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:agent-config/charters/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	return s
}

func manifestTree(settings string, files ...string) Tree {
	return Tree{Commit: "c1", Files: files, Read: func(p string) ([]byte, bool, error) {
		return []byte(settings), p == claudeSettingsPath, nil
	}}
}

const settingsTwo = `{"hooks":{"PreToolUse":[{"hooks":[{"type":"command","command":"node \"$CLAUDE_PROJECT_DIR\"/scripts/agent-guard/preflight.js"}]}],
"Stop":[{"hooks":[{"command":"node scripts/thread-heartbeat.js turn_end"},{"command":"node scripts/agent-guard/preflight.js"}]}]}}`

func TestServicesManifestListsAndFirstSightings(t *testing.T) {
	s := manifestScanner(t)
	t0 := time.Date(2026, 12, 4, 20, 0, 0, 0, time.UTC)
	s.keepServicesManifest("infra", manifestTree(settingsTwo,
		claudeSkillsRoot+"phase-execution/SKILL.md", claudeSkillsRoot+"phase-execution/ref.md", claudeSkillsRoot+"Owner Check/SKILL.md", "README.md"), t0)
	m := s.servicesManifest()
	if m == nil || strings.Join(m.Claude.Hooks, ",") != "preflight,thread-heartbeat" || strings.Join(m.Claude.Skills, ",") != "owner-check,phase-execution" {
		t.Fatalf("hooks named by script, deduped; skills by folder with a SKILL.md, cleaned: %+v", m)
	}
	if m.Claude.Digest != manifestDigest([]string{"preflight", "thread-heartbeat"}, []string{"owner-check", "phase-execution"}) || len(m.Claude.Digest) != 16 {
		t.Fatalf("digest: %q", m.Claude.Digest)
	}
	t1 := t0.Add(10 * time.Minute)
	s.keepServicesManifest("infra", manifestTree(settingsTwo, claudeSkillsRoot+"phase-execution/SKILL.md", claudeSkillsRoot+"new-one/SKILL.md"), t1)
	m = s.servicesManifest()
	if !m.Claude.Since["skill:phase-execution"].Equal(t0) || !m.Claude.Since["skill:new-one"].Equal(t1) || !m.First.Equal(t0) {
		t.Fatalf("an old name keeps its sighting, a new one gets this scan's: %+v", m.Claude.Since)
	}
	if _, ok := m.Claude.Since["skill:owner-check"]; ok {
		t.Fatal("a name that left main loses its sighting")
	}
	if strings.Join(m.Codex.Hooks, ",") != "codex-pretooluse,codex-stop,seat-card,thread-heartbeat" || m.Codex.Skills != nil {
		t.Fatalf("codex: the guard checker's set, no skills: %+v", m.Codex)
	}
}

// Control: another repository's settings never set the lists.
func TestServicesManifestOnlyFromTheRostersRepository(t *testing.T) {
	s := manifestScanner(t)
	s.keepServicesManifest("trade", manifestTree(settingsTwo), time.Now())
	if s.servicesManifest() != nil {
		t.Fatal("only the roster's repository")
	}
}

func TestManifestDigestMatchesTheHeartbeatsJSON(t *testing.T) {
	// python: json.dumps([["a"],["b","c"]], separators=(',',':')) -> [["a"],["b","c"]]
	if got := manifestDigest([]string{"a"}, []string{"b", "c"}); got != "2c16bd4a434efd38" {
		t.Fatalf("python's digest of the same lists: %s", got)
	}
}
