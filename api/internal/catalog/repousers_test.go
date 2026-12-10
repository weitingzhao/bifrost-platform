package catalog

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
	"time"
)

// 2026-11-25, Foundation (R0D, #719 s5): "who still uses this repository"
// was a script run on a local checkout. Each repository's scan keeps which
// dependency files name another repository, by kind; the cluster's scan
// keeps workloads carrying the name. A longer name is not a mention of a
// shorter one, a repository does not use itself, and a file of no dependency
// kind is not read. The control: a repository nobody names has no users.
func TestRepoUsersAreReadFromDependencyFiles(t *testing.T) {
	now := time.Date(2026, 11, 25, 0, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}}
	repos, _ := json.Marshal([]string{"bifrost-platform", "bifrost-platform-plugin", "bifrost-trade-api", "infra", "lonely", ClusterRepo})
	_ = s.kept().Write(keptRepos, repos)
	files := map[string]string{
		"k8s/cicd/pipeline-land.yaml": "git-url: http://gitea/bifrost/bifrost-platform.git\n",
		"k8s/overlays/stg/app.yaml":   "image: bifrost-trade-api\n",
		"scripts/release/release.sh":  "repo=bifrost-platform-plugin\n",
		"docs/README.md":              "bifrost-trade-api\n",
		"agent-config/x.json":         `{"self": "infra", "r": "bifrost-trade-api"}`,
		"console/Dockerfile":          "FROM x\nCOPY bifrost-platform-plugins/ .\n",
	}
	var list []string
	for f := range files {
		list = append(list, f)
	}
	s.keepRepoRefs("infra", Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}, now)
	s.keepRepoRefs(ClusterRepo, Tree{Commit: "k", Files: []string{"bifrost-stg/trade-api", "data/postgres"}}, now)
	doc, ok := s.repoUsers("")
	if !ok || len(doc.Repos) != 5 {
		t.Fatalf("%+v", doc)
	}
	got := map[string]RepoUsers{}
	for _, r := range doc.Repos {
		got[r.Repo] = r
	}
	if k := got["bifrost-platform"].Kinds; k["clone"] != 1 || len(k) != 1 {
		t.Errorf("platform %+v", got["bifrost-platform"])
	}
	if k := got["bifrost-platform-plugin"].Kinds; k["governance"] != 1 || k["build"] != 0 {
		t.Errorf("plugin %+v (bifrost-platform-plugins is another name)", got["bifrost-platform-plugin"])
	}
	if k := got["bifrost-trade-api"].Kinds; k["build"] != 0 || k["governance"] != 1 || k["cluster-object"] != 1 || len(got["bifrost-trade-api"].Users) != 2 {
		t.Errorf("trade-api %+v (an overlay is not a dependency kind; README is not read)", got["bifrost-trade-api"])
	}
	if len(got["lonely"].Users) != 0 || len(got["infra"].Users) != 0 {
		t.Errorf("no users: %+v %+v", got["lonely"], got["infra"])
	}
	if _, ok := doc.Read["infra"]; !ok || len(doc.NotRead) != 4 {
		t.Errorf("read %v not read %v", doc.Read, doc.NotRead)
	}
	w := httptest.NewRecorder()
	RepoUsersRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/repo-users?repo=nowhere", nil))
	if w.Code != 404 {
		t.Errorf("unknown repo: %d", w.Code)
	}
}

// 2026-11-25, Foundation: a repository is retired when nothing depends on it
// any more, so the registry's retired names (no longer in the organization)
// are looked for too; their own tree is not read. The control: a retired
// name nobody writes has no users and is still listed.
func TestRetiredRepositoriesAreLookedFor(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "repository", Sources: []string{"infra:k8s/cicd/repositories.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra", "bifrost-platform"})
	_ = s.kept().Write(keptRepos, repos)
	reg, _ := json.Marshal(keptRepoRows{Rows: []RepositoryRow{{Name: "bifrost-analytics", Tier: RetiredTier}, {Name: "gone-quietly", Tier: RetiredTier}, {Name: "bifrost-platform", Tier: RetiredTier}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	s.keepRepoRefs("infra", Tree{Commit: "c", Files: []string{"scripts/guard.sh", "k8s/cicd/repositories.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte("refuse bifrost-analytics\n"), true, nil
	}}, time.Time{})
	doc, ok := s.repoUsers("bifrost-analytics")
	if !ok || len(doc.Repos) != 1 || !doc.Repos[0].Retired || doc.Repos[0].Kinds["governance"] != 1 || doc.Repos[0].Kinds["clone"] != 0 {
		t.Fatalf("%+v", doc)
	}
	if doc, ok := s.repoUsers("gone-quietly"); !ok || len(doc.Repos[0].Users) != 0 {
		t.Errorf("a retired name nobody writes: %+v", doc)
	}
	if all, _ := s.repoUsers(""); len(all.Repos) != 4 {
		t.Errorf("listed and retired, a listed one marked retired counted once: %+v", all.Repos)
	}
}

// m_01M9GKGFA85ZGMKZCHHWVY8GGD: a repository publishes its own package, and
// its users' package.json pins a version of it. The control: a file: path, and
// the same address outside package.json, carry none.
func TestRepoUsersCarryThePinnedPackageVersion(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	repos, _ := json.Marshal([]string{"bifrost-sdk", "bifrost-sdk-extra", "bifrost-ui", "app"})
	_ = s.kept().Write(keptRepos, repos)
	url := "http://192.168.10.73:30300/api/packages/bifrost-packages/generic/bifrost-sdk/0.0.1/bifrost-sdk.tgz"
	files := map[string]string{
		"web/package.json": `{"dependencies": {"@bifrost/sdk": "` + url + `", "@bifrost/ui": "file:../bifrost-ui"}}`,
		"Dockerfile":       "ADD " + url + " /sdk.tgz\n",
	}
	s.keepRepoRefs("app", Tree{Commit: "c", Files: []string{"web/package.json", "Dockerfile"}, Read: func(p string) ([]byte, bool, error) { return []byte(files[p]), true, nil }}, time.Time{})
	doc, _ := s.repoUsers("")
	got := map[string]string{}
	for _, r := range doc.Repos {
		for _, u := range r.Users {
			for _, f := range u.Files {
				got[f.To+" "+f.File] = f.Version
			}
		}
	}
	want := map[string]string{"bifrost-sdk web/package.json": "0.0.1", "bifrost-sdk Dockerfile": "", "bifrost-ui web/package.json": ""}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if g, ok := got[k]; !ok || g != v {
			t.Errorf("%s: version %q (read %v), want %q", k, g, ok, v)
		}
	}
}
