package catalog

import (
	"encoding/json"
	"testing"
	"time"
)

// 2026-12-05, the approvals line (10-cockpit/I16): the ledger's debt per
// line reads the tech-debt list the map keeps. The scan keeps the text whole
// with the commit it read and when. The controls: before a scan, and on a
// repository the index does not name, nothing is kept; a file gone from the
// tree is kept as empty, not as the last text.
func TestTechDebtTextIsKeptWithItsCommit(t *testing.T) {
	now := time.Date(2026, 12, 5, 4, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	if _, _, _, ok := s.TechDebt(); ok {
		t.Fatal("kept before any scan")
	}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "tech-debt", Sources: []string{"infra:agent-config/TECH_DEBT.md"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	body := "# TECH_DEBT\n\n## TD-1 x\n- 领域：foundation\n"
	read := func(found bool) Tree {
		return Tree{Commit: "c1", Read: func(p string) ([]byte, bool, error) {
			if p != "agent-config/TECH_DEBT.md" || !found {
				return nil, false, nil
			}
			return []byte(body), true, nil
		}}
	}
	s.keepTechDebt("plat", read(true))
	if _, _, _, ok := s.TechDebt(); ok {
		t.Fatal("kept from a repository the index does not name")
	}
	s.keepTechDebt("infra", read(true))
	raw, commit, at, ok := s.TechDebt()
	if !ok || string(raw) != body || commit != "c1" || !at.Equal(now) {
		t.Fatalf("%q %q %v %v", raw, commit, at, ok)
	}
	s.keepTechDebt("infra", read(false))
	if raw, _, _, ok := s.TechDebt(); !ok || len(raw) != 0 {
		t.Fatalf("gone file kept as %q", raw)
	}
}
