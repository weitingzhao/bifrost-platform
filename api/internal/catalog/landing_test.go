package catalog

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-11-30, LAW-1 ten (s-land): each clause in force is exempt or lands
// somewhere; the register gives the clause ids and aliases. A wall's law:
// naming a clause by id or alias lands it by block; a lands: declaration
// by its kind. The controls: a law: naming the law alone is listed apart
// and lands nothing; a clause no one names is unlanded; an exempt one is
// exempt; a clause the register has not is unmatched; outside PROD the
// reading does not judge.
func TestClausesLandByWallsAndLandsDeclarations(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/code-health/baselines.env": "# wall: baseline.a law: LAW-9 四 guards: x\nA_BASELINE=1\n# wall: baseline.b law: LAW-9.2\nB_BASELINE=2\n# wall: baseline.c law: LAW-5\nC_BASELINE=3\n",
		"scripts/readings.py":               "# lands: LAW-8.2 kind: measure\n# lands: LAW-99.1 kind: do\nx = 1\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	tree := Tree{Commit: "c1", Files: list, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC))
	clauses := []LawClause{
		{ID: "LAW-9.4", Law: "LAW-9", Aliases: []string{"LAW-9 四", "LAW-9 4"}},
		{ID: "LAW-9.2", Law: "LAW-9", Aliases: []string{"LAW-9 二"}},
		{ID: "LAW-8.2", Law: "LAW-8"},
		{ID: "LAW-8.3", Law: "LAW-8"},
		{ID: "LAW-0.1", Law: "LAW-0", Exempt: true},
	}
	r := s.landing(clauses)
	if !r.Measured || r.TotalClauses != 5 || r.Landed != 3 || r.Unlanded != 1 || r.Exempt != 1 {
		t.Errorf("%+v", r)
	}
	if r.ByKind["block"] != 2 || r.ByKind["measure"] != 1 {
		t.Errorf("by kind %+v", r.ByKind)
	}
	if len(r.LawOnly) != 1 || len(r.Unmatched) != 1 {
		t.Errorf("law only %v unmatched %v", r.LawOnly, r.Unmatched)
	}
	if u := s.landing(nil); u.Measured || u.Note == "" {
		t.Errorf("outside PROD: %+v", u)
	}
}

// 2026-12-01, the UI line: law codes are DAO, CORE, LAW and ZONE, and the
// scan read LAW and CORE only, so ZONE-1.1 to 1.4 declared in agent-config
// stayed unlanded. A lands: and a law: naming a ZONE clause now land it; the
// control is the LAW clause beside them, landed as before.
func TestZoneClausesLand(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:scripts/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"scripts/code-health/baselines.env": "# wall: baseline.z law: ZONE-1.2 guards: x\nZ_BASELINE=1\n",
		"scripts/readings.py":               "# lands: ZONE-1.1 kind: do\n# lands: LAW-8.2 kind: measure\nx = 1\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	tree := Tree{Commit: "c1", Files: list, Read: func(p string) ([]byte, bool, error) {
		v, ok := files[p]
		return []byte(v), ok, nil
	}}
	s.keepWalls("infra", tree, time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))
	r := s.landing([]LawClause{{ID: "ZONE-1.1", Law: "ZONE-1"}, {ID: "ZONE-1.2", Law: "ZONE-1"}, {ID: "LAW-8.2", Law: "LAW-8"}})
	if r.Landed != 3 || r.Unlanded != 0 || r.ByKind["do"] != 1 || r.ByKind["block"] != 1 {
		t.Errorf("%+v", r)
	}
}

// 2026-12-01, the legislation line (LAW-1 ten): a clause that defines rather
// than directs may be marked as needing no landing point in the index's
// class law-exempt, and only why definition exempts (the audit judged any
// other reason a loosening of the measure). The controls: a row with another
// why and a row naming no clause of the register exempt nothing and are
// listed; a clause with no row stays unlanded.
func TestDefinitionRowsExemptAClause(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "law-exempt", Sources: []string{"infra:scripts/laws/exempt.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	body := "version: 1\nexempt:\n  - {clause: LAW-5.1, why: definition, by: plan, at: 2026-12-01}\n  - {clause: LAW-5.2, why: hard to measure}\n  - {clause: LAW-77.1, why: definition}\n"
	s.keepLawExempt("infra", Tree{Commit: "c", Files: []string{"scripts/laws/exempt.yaml"}, Read: func(string) ([]byte, bool, error) { return []byte(body), true, nil }})
	r := s.landing([]LawClause{{ID: "LAW-5.1", Law: "LAW-5"}, {ID: "LAW-5.2", Law: "LAW-5"}, {ID: "LAW-5.3", Law: "LAW-5"}})
	if r.Rule != 2 || r.Exempt != 1 || r.Unlanded != 2 {
		t.Errorf("%+v", r)
	}
	want := "LAW-5.2: why is hard to measure, only definition exempts|LAW-77.1: not a clause of the register"
	if got := strings.Join(r.ExemptRefused, "|"); got != want {
		t.Errorf("refused %q", got)
	}
}
