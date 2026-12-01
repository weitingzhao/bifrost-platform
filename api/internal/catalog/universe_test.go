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
	reg, _ := json.Marshal(keptRepoRows{Rows: []repoRow{{Name: "plat", Tier: "foundation"}, {Name: "pay", Tier: "shared"}, {Name: "tool", Tier: "tenant"}, {Name: "eng", Tier: "shared"}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	rev, _ := json.Marshal(map[string]map[string]Review{"pay": {".": {Verdict: VerdictClaim, Domain: "payload"}}})
	_ = s.kept().Write(keptOthers, rev)
	s.keepUniverse("plat", Tree{Commit: "c2", Files: []string{"a.go"}}, time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC))
	u := s.universe()
	if len(u.Repos) != 1 || u.Repos[0].Commit != "c2" || u.Left["pay"] == "" || u.Left["tool"] != "tier tenant" || len(u.Missing) != 1 || u.Missing[0] != "eng" {
		t.Fatalf("%+v", u)
	}
}
