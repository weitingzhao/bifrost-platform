package catalog

import (
	"encoding/json"
	"testing"
	"time"
)

// 2026-12-01, the legislation line: five rounds of checkups each found
// something new because the map read the repositories from Gitea while the
// scans read a local checkout without bifrost-engine. The map names the
// universe: the registry's foundation and shared repositories, payload left
// out, each at the commit the round read. The controls: a payload
// repository and a tier outside the two are left with a reason; a
// registered repository no round read is missing.
func TestUniverseNamesTheRepositoriesAndCommits(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	repos, _ := json.Marshal([]string{"plat", "pay", "tool", "eng"})
	_ = s.kept().Write(keptRepos, repos)
	reg, _ := json.Marshal(keptRepoRows{Rows: []RepositoryRow{{Name: "plat", Tier: "foundation"}, {Name: "pay", Tier: "shared"}, {Name: "tool", Tier: "tenant"}, {Name: "eng", Tier: "shared"}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	rev, _ := json.Marshal(map[string]map[string]Review{"pay": {".": {Verdict: VerdictClaim, Domain: "payload"}}})
	_ = s.kept().Write(keptOthers, rev)
	s.keepUniverse("plat", Tree{Commit: "c2", Files: []string{"a.go"}}, time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))
	u := s.universe()
	if len(u.Repos) != 1 || u.Repos[0].Commit != "c2" || u.Left["pay"] == "" || u.Left["tool"] != "tier tenant" || len(u.Missing) != 1 || u.Missing[0] != "eng" {
		t.Fatalf("%+v", u)
	}
}

// 2026-12-01, the CI line: the repository registry was kept each round but
// no read route gave its rows, so ciscore would have parsed the infra file.
// GET /catalog/repositories answers the kept rows with where and when they
// were read. The control: before any round kept the registry it says so and
// is not measured.
func TestRepositoriesAnswerTheKeptRegistry(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	if r := s.Repositories(); r.Measured || r.Note == "" || len(r.Rows) != 0 {
		t.Errorf("before a round: %+v", r)
	}
	yes := true
	reg, _ := json.Marshal(keptRepoRows{Repo: "infra", Commit: "c1", Path: "k8s/cicd/repositories.yaml", At: time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC),
		Rows: []RepositoryRow{{Name: "plat", Tier: "foundation", Domain: "foundation", Public: &yes, Ready: &yes, Purpose: "the control plane"}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	r := s.Repositories()
	if !r.Measured || r.Repo != "infra" || r.Commit != "c1" || r.At == nil || len(r.Rows) != 1 || r.Rows[0].Ready == nil || !*r.Rows[0].Ready {
		t.Errorf("%+v", r)
	}
}
