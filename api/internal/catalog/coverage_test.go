package catalog

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-12-01, the evaluation domain's checkup coverage: each check states
// what it read and every file it left out as a glob with a reason, and the
// platform counts what should have been read from the globs. Tried on main's
// platform, infra and ui trees, read equalled should with 26, 35 and 9 globs
// (a glob per directory went to 116 for platform before the test data
// patterns came first). The controls: a glob never matches a read file, and
// every unread file matches one.
func TestExcludedGlobsCoverExactlyTheUnreadFiles(t *testing.T) {
	files := []string{
		"README.md", "LICENSE", "go.mod",
		"api/a.go", "api/b.sql", "api/x/testdata/t.go", "api/Makefile",
		"api/y/c.go", "api/y/d.png",
		"docs/one.md", "docs/two/three.md",
		"console/src/p.tsx", "console/src/__tests__/p.test.tsx", "console/src/styles/s.css", "console/package.json",
		"scripts/git-hooks/pre-push", "scripts/other.sh",
	}
	roots := []string{"api", "console/src", "scripts/git-hooks"}
	read := wallsRead(roots, files)
	for _, f := range []string{"api/a.go", "api/y/c.go", "console/src/p.tsx", "scripts/git-hooks/pre-push"} {
		if !read[f] {
			t.Errorf("%s not read", f)
		}
	}
	ex, ok := excludedOf(files, read, roots)
	if !ok {
		t.Fatalf("too many globs: %v", ex)
	}
	for _, f := range files {
		n := 0
		for _, e := range ex {
			if coverageGlobRe(e.Glob).MatchString(f) {
				n++
			}
		}
		if read[f] && n > 0 {
			t.Errorf("read %s matched by a glob", f)
		}
		if !read[f] && n == 0 {
			t.Errorf("unread %s matched by no glob: %v", f, ex)
		}
	}
	whys := map[string]string{}
	for _, e := range ex {
		whys[e.Glob] = e.Why
	}
	if whys["docs/**"] != whyOutsideWallRoots || whys["**/testdata/**"] != whyTestData || whys["console/src/styles/**"] != whyNotWallType {
		t.Errorf("%v", whys)
	}
}

// Same origin: records go only for the universe's repositories, once per
// commit and rule; a refused record is handed again next round. The control:
// a payload-tier repository reports nothing.
func TestCoverageIsReportedOncePerCommitAndRule(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	_ = s.kept().Write(keptRepoRegistry, []byte(`{"repo":"infra","commit":"c","path":"r.yaml","rows":[{"name":"plat","tier":"foundation"},{"name":"app","tier":"payload"}]}`))
	var got []Coverage
	fail := true
	s.Coverage = func(_ context.Context, c Coverage) error {
		if fail && c.Item == "homes" {
			return context.DeadlineExceeded
		}
		got = append(got, c)
		return nil
	}
	tree := Tree{Commit: strings.Repeat("a", 40), Files: []string{"api/a.go", "docs/x.md"}}
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	s.reportCoverage(context.Background(), "app", tree, now)
	if len(got) != 0 {
		t.Fatalf("payload reported: %+v", got)
	}
	s.reportCoverage(context.Background(), "plat", tree, now)
	items := func() string {
		var out []string
		for _, c := range got {
			out = append(out, c.Item)
		}
		return strings.Join(out, ",")
	}
	if items() != "walls,landing,claims" {
		t.Fatalf("first round %s", items())
	}
	if got[0].Read != 1 || got[0].FilesSHA256 != filesSHA256(tree.Files) || len(got[0].Excluded) != 1 || got[0].Excluded[0].Glob != "docs/**" {
		t.Errorf("walls %+v", got[0])
	}
	fail = false
	s.reportCoverage(context.Background(), "plat", tree, now.Add(time.Hour))
	if items() != "walls,landing,claims,homes" {
		t.Errorf("second round %s", items())
	}
	tree.Commit = strings.Repeat("b", 40)
	s.reportCoverage(context.Background(), "plat", tree, now.Add(2*time.Hour))
	if len(got) != 8 {
		t.Errorf("new commit: %d records", len(got))
	}
}
