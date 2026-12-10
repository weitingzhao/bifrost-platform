package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

// m_01M9GKNV2XA7C3YQAZHR4GCVHB: the Lobby shows which repositories we keep.
// One row each, by the round the class check reads. A registered one not yet
// listed is not built, a listed one with no row is not registered. The
// controls: governance mentions and the registry's own repository are no use;
// a commit time that cannot be read is null, never an old one.
func TestTheRepositoriesWeKeepAreListedWithTheirState(t *testing.T) {
	landed := time.Date(2026, 12, 10, 9, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, CommitTime: func(_ context.Context, repo, _ string) (time.Time, error) {
		if repo == "dark" {
			return time.Time{}, errors.New("gitea down")
		}
		return landed, nil
	}}
	if l := s.RepoList(); l.Measured || l.Note == "" || l.Rows == nil {
		t.Fatalf("before a round: %+v", l)
	}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "repository", Sources: []string{"infra:k/repositories.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	live, _ := json.Marshal([]string{"app", "dark", "infra", "lib", "stray", ClusterRepo, DatabaseRepo})
	_ = s.kept().Write(keptRepos, live)
	tree := func(files map[string]string) Tree {
		var list []string
		for f := range files {
			list = append(list, f)
		}
		return Tree{Commit: "c", Files: list, Read: func(p string) ([]byte, bool, error) {
			v, ok := files[p]
			return []byte(v), ok, nil
		}}
	}
	trees := map[string]Tree{
		"infra": tree(map[string]string{"k/repositories.yaml": `repositories:
  - {name: app, tier: payload, domain: payload, public: true, purpose: p}
  - {name: dark, tier: shared}
  - {name: infra, tier: foundation}
  - {name: lib, tier: shared, public: false}
  - {name: planned, tier: payload}
  - {name: old, tier: retired}
`, "k8s/cicd/pipeline.yaml": "lib app dark"}),
		"app":   tree(map[string]string{"package.json": `{"a": "http://x/generic/lib/0.0.2/lib.tgz"}`, "scripts/x.sh": "dark\n"}),
		"dark":  tree(nil),
		"lib":   tree(nil),
		"stray": tree(nil),
	}
	s.Source = func(_ context.Context, repo string) (Tree, error) { return trees[repo], nil }
	for _, n := range []string{"app", "dark", "infra", "lib", "stray"} {
		if _, err := s.ScanOnce(context.Background(), n); err != nil {
			t.Fatal(err)
		}
	}
	l := s.RepoList()
	if !l.Measured || l.Check == nil || len(l.Rows) != 7 {
		t.Fatalf("%+v", l)
	}
	if l.States[RepoInUse]+l.States[RepoNotRegistered] != l.Check.Live || l.States[RepoInUse]+l.States[RepoNotBuilt]+l.States[RepoRetired] != l.Check.Registered {
		t.Errorf("states %v do not add up to the check %+v", l.States, l.Check)
	}
	rows := map[string]RepoListRow{}
	for _, r := range l.Rows {
		rows[r.Name] = r
	}
	for n, want := range map[string]string{"app": RepoInUse, "planned": RepoNotBuilt, "stray": RepoNotRegistered, "old": RepoRetired} {
		if rows[n].State != want {
			t.Errorf("%s reads %q, want %q", n, rows[n].State, want)
		}
	}
	if u := rows["lib"].UsedBy; len(u) != 1 || u[0] != (RepoUse{Repo: "app", Version: "0.0.2"}) {
		t.Errorf("lib used by %+v", u)
	}
	if len(rows["dark"].UsedBy) != 0 || len(rows["app"].UsedBy) != 0 {
		t.Errorf("a governance mention or the registry's own repository counted as a use: %+v %+v", rows["dark"], rows["app"])
	}
	if at := rows["app"].LastCommit; at == nil || !at.Equal(landed) {
		t.Errorf("app's last commit %v", at)
	}
	for _, n := range []string{"dark", "planned", "old"} {
		if rows[n].LastCommit != nil {
			t.Errorf("%s's last commit should be unread: %v", n, rows[n].LastCommit)
		}
	}
	if rows["app"].Public == nil || !*rows["app"].Public || rows["stray"].Public != nil {
		t.Errorf("public: %+v %+v", rows["app"], rows["stray"])
	}
	// A newer main whose time is not read yet has no time.
	trees["app"] = Tree{Commit: "c2", Files: trees["app"].Files, Read: trees["app"].Read}
	s.CommitTime = func(context.Context, string, string) (time.Time, error) { return time.Time{}, errors.New("down") }
	_, _ = s.ScanOnce(context.Background(), "app")
	for _, r := range s.RepoList().Rows {
		if r.Name == "app" && r.LastCommit != nil {
			t.Errorf("an older commit's time shown for a newer main: %v", r.LastCommit)
		}
	}
}
