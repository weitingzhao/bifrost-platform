package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"testing"
)

// 2026-11-23, R0B (Foundation): the list of repositories was written in five
// places that disagreed (11 in two files, 14 in the Gitea organization) and
// class repository had no source, so a repository could appear or vanish
// with nothing to compare. The registry the index names is compared with the
// organization each round. The control: a registered, listed repository whose
// domain matches the map's claim raises nothing. STG 11-23 19:44Z the first
// reading listed cluster and platform-db as not registered: the round's list
// carries the pool's two non-Gitea repositories, which are left out.
func TestRepositoriesAreComparedWithTheOrganization(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "repository", Sources: []string{"infra:k/repositories.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	live, _ := json.Marshal([]string{"ok", "new", "old", "wrong", "twice", ClusterRepo, DatabaseRepo})
	_ = s.kept().Write(keptRepos, live)
	_ = s.kept().Write(keptOthers, []byte(`{"ok":{".":{"verdict":"claim","domain":"payload","reason":"r"}},"wrong":{".":{"verdict":"claim","domain":"payload","reason":"r"}}}`))
	tree := Tree{Commit: "c", Files: []string{"k/repositories.yaml"}, Read: func(string) ([]byte, bool, error) {
		return []byte(`repositories:
  - {name: ok, tier: payload, domain: payload, public: true, ready: false, purpose: p}
  - {name: gone, tier: payload, domain: payload}
  - {name: analytics, tier: retired}
  - {name: old, tier: retired}
  - {name: wrong, tier: payload, domain: foundation}
  - {name: twice, domain: nowhere}
  - {name: twice}
`), true, nil
	}}
	s.keepRepoRegistry("other", tree)
	if c := s.repositoryCheck(nil); c.Measured {
		t.Fatalf("a repository the index does not name is not read: %+v", c)
	}
	s.keepRepoRegistry("infra", tree)
	c := s.repositoryCheck([]contractDomain{{ID: "payload"}, {ID: "foundation"}})
	if !c.Measured || c.Registered != 6 || c.Live != 5 {
		t.Fatalf("%+v", c)
	}
	if strings.Join(c.NotRegistered, ",") != "new" || strings.Join(c.NotLive, ",") != "gone" {
		t.Errorf("not registered %v, not live %v", c.NotRegistered, c.NotLive)
	}
	want := []string{
		"old: retired but still in the organization",
		"twice: domain nowhere is not a domain of the table",
		"twice: named by more than one row",
		"wrong: domain foundation but the map's claim is payload",
	}
	if strings.Join(c.Problems, "|") != strings.Join(want, "|") {
		t.Errorf("problems %q", c.Problems)
	}
}

// 2026-12-01, LAW-11.2 dispatched to the map unlanded (laws_landing rule 1):
// a tier of more than 16 repositories is split too fine, and nothing counted
// a tier. The control: the 16th live repository of a tier raises nothing; the
// 17th does, and retired or unlisted rows are not counted.
func TestATierOfMoreThanSixteenRepositoriesIsAProblem(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "repository", Sources: []string{"infra:k/repositories.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	var live []string
	var yml strings.Builder
	yml.WriteString("repositories:\n")
	for i := 0; i < LayerMax; i++ {
		n := fmt.Sprintf("p%02d", i)
		live = append(live, n)
		yml.WriteString("  - {name: " + n + ", tier: payload}\n")
	}
	yml.WriteString("  - {name: gone, tier: payload}\n  - {name: old, tier: retired}\n  - {name: f, tier: foundation}\n")
	live = append(live, "f")
	run := func() ClassCheck {
		raw, _ := json.Marshal(live)
		_ = s.kept().Write(keptRepos, raw)
		body := yml.String()
		s.keepRepoRegistry("infra", Tree{Commit: "c", Files: []string{"k/repositories.yaml"}, Read: func(string) ([]byte, bool, error) { return []byte(body), true, nil }})
		return s.repositoryCheck(nil)
	}
	c := run()
	if c.Tiers["payload"] != LayerMax || c.Tiers["foundation"] != 1 || len(c.Problems) != 0 {
		t.Fatalf("control: %+v", c)
	}
	yml.WriteString("  - {name: p16, tier: payload}\n")
	live = append(live, "p16")
	c = run()
	if strings.Join(c.Problems, "|") != "tier payload: 17 repositories, more than 16" {
		t.Errorf("problems %q", c.Problems)
	}
}

// 2026-12-10, m_01M9GD5X: a new repository is created in one call that writes
// its registry row and nothing in the platform's repository, so its claim is
// read from that row. The controls: a written review wins, a retired row and
// a repository with its own table claim nothing from the registry.
func TestARepositoryWithNoTableIsClaimedByItsRegistryRow(t *testing.T) {
	k := memKept{}
	plain := Tree{Commit: "c", Files: []string{"README.md", "src/a.py"}, Read: func(string) ([]byte, bool, error) { return nil, false, nil }}
	tabled := Tree{Commit: "c", Files: []string{"README.md", OwnershipPath}, Read: func(p string) ([]byte, bool, error) {
		return []byte(`{"packages":{},"paths":{}}`), p == OwnershipPath, nil
	}}
	trees := map[string]Tree{"fresh": plain, "shop": plain, "reviewed": plain, "left": plain, "nodomain": plain, "tabled": tabled}
	s := &Scanner{Kept: k, Source: func(_ context.Context, r string) (Tree, error) { return trees[r], nil }}
	rows, _ := json.Marshal(keptRepoRows{Repo: "infra", Path: "k/repositories.yaml", Rows: []RepositoryRow{
		{Name: "fresh", Tier: "shared", Domain: "ui"}, {Name: "shop", Tier: "payload", Domain: "payload"},
		{Name: "reviewed", Domain: "payload"}, {Name: "left", Tier: RetiredTier, Domain: "ui"}, {Name: "nodomain"}, {Name: "tabled", Domain: "payload"},
	}})
	_ = s.kept().Write(keptRepoRegistry, rows)
	_ = s.kept().Write(keptOthers, []byte(`{"reviewed":{".":{"verdict":"claim","domain":"delivery","reason":"r"}}}`))
	for repo, want := range map[string]string{"fresh": "ui", "shop": "payload", "reviewed": "delivery", "left": "", "nodomain": "", "tabled": ""} {
		p, err := s.ScanOnce(context.Background(), repo)
		if err != nil || !p.Measured {
			t.Fatalf("%s: %+v %v", repo, p, err)
		}
		if got := s.repoClaim(repo); got != want {
			t.Errorf("%s: repoClaim %q, want %q", repo, got, want)
		}
		if p.Whole != (repo == "shop") {
			t.Errorf("%s: whole %v", repo, p.Whole)
		}
		for _, e := range p.Entries {
			if e.Path == "." && ((want != "") != (e.Review != nil) || (e.Review != nil && e.Review.Domain != want)) {
				t.Errorf("%s: %s reviewed %+v, want %q", repo, e.Path, e.Review, want)
			}
		}
		if repo == "fresh" && (p.Unreviewed != 0 || len(p.Entries) != 2) {
			t.Errorf("fresh: every entry is claimed: %+v", p)
		}
	}
}
