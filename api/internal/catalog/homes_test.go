package catalog

import (
	"encoding/json"
	"testing"
	"time"
)

// 2026-11-30, LAW-18 two and s1 (ruling #812): a repository's main holds
// code and its tests, configuration, documents for users and governance
// files; the rest, and what the legislation line's list says is not a home,
// is outside the four and is counted. The control: a payload repository is
// out of scope (ruling #809), and a README or a docs/ page is a document.
func TestFilesOutsideTheFourClassesAreCounted(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "home", Sources: []string{"infra:agent-config/homes.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra", "trade"})
	_ = s.kept().Write(keptRepos, repos)
	_ = s.kept().Write(keptOthers, []byte(`{"trade":{".":{"verdict":"claim","domain":"payload","reason":"r"}}}`))
	list := "version: 1\ngovernance_files:\n  - CLAUDE.md\n  - agent-config/charters/**\nnot_a_home:\n  - agent-config/work/**\n  - agent-config/WORK.md\n"
	files := []string{"agent-config/homes.yaml", "CLAUDE.md", "agent-config/charters/1-plan.md", "agent-config/work/x/plan.md",
		"agent-config/WORK.md", "scripts/a.sh", "scripts/a_test.py", "k8s/app.yaml", ".gitignore", "README.md", "docs/RELEASE.md",
		"notes/idea.md", "dump.csv"}
	tree := Tree{Commit: "c", Files: files, Read: func(p string) ([]byte, bool, error) { return []byte(list), p == "agent-config/homes.yaml", nil }}
	now := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	s.keepHomesList("infra", tree)
	s.keepHomes("infra", tree, now)
	s.keepHomes("trade", tree, now)
	h := s.homes()
	if h == nil || h.ListVersion != 1 || h.Rule != HomesRule || len(h.Repos) != 1 || len(h.OutOfScope) != 1 {
		t.Fatalf("%+v", h)
	}
	want := map[string]int{"governance": 2, "outside": 4, "code": 2, "config": 3, "docs": 2}
	for c, n := range want {
		if h.ByClass[c] != n {
			t.Errorf("%s: %d, want %d (%v)", c, h.ByClass[c], n, h.ByClass)
		}
	}
	if h.Outside != 4 || h.Repos[0].OutsideByDir["agent-config/work"] != 1 || h.Repos[0].OutsideByDir["(root)"] != 1 {
		t.Errorf("outside %d by dir %v", h.Outside, h.Repos[0].OutsideByDir)
	}
}
