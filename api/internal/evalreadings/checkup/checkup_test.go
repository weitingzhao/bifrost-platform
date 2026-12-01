package checkup

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
)

const (
	commitA = "0123456789abcdef0123456789abcdef01234567"
	shaA    = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	shaB    = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

func intp(n int) *int { return &n }

func good() Report {
	return Report{Item: "comments", Rule: "comments_scan.py 3", Repo: "bifrost-engine", Commit: commitA, FilesSHA256: shaA,
		Read: intp(10), Excluded: []Excluded{{Glob: "vendor/**", Why: "third-party code"}}, CheckedAt: "2026-11-30T10:00:00-06:00", Session: "local_abc"}
}

// Origin: 2026-11-30, five audit rounds each missed files a check never read
// (engine on Gitea only); coverage had no system record. A good record with
// the platform's fields passes the register; the controls: an unknown item,
// a short commit, too many exclusions, a missing read, an absolute glob and
// an exclusion without a reason are refused.
func TestARecordIsABodyTheRegisterAccepts(t *testing.T) {
	body, err := Body(good())
	if err != nil {
		t.Fatal(err)
	}
	if body["checked_at"] != "2026-11-30T16:00:00Z" {
		t.Fatalf("checked_at is kept in UTC: %v", body["checked_at"])
	}
	Platform(body, good(), Tree{Files: []string{"a.go", "vendor/x/y.go"}, FilesSHA256: shaB},
		[]UniverseRepo{{Repo: "bifrost-ui"}, {Repo: "bifrost-engine", Commit: commitA}})
	if err := eventlog.CheckBody(Type, body); err != nil {
		t.Fatalf("refused by the register: %v", err)
	}
	// A repository not in the universe has no universe commit; still accepted.
	other := good()
	other.Repo = "elsewhere"
	b2, _ := Body(other)
	Platform(b2, other, Tree{Files: []string{"a"}, FilesSHA256: shaB}, []UniverseRepo{{Repo: "bifrost-ui", Commit: commitA}})
	if _, ok := b2["platform_universe_commit"]; ok {
		t.Fatal("a repository outside the universe got a universe commit")
	}
	if err := eventlog.CheckBody(Type, b2); err != nil {
		t.Fatalf("outside the universe refused by the register: %v", err)
	}

	many := good()
	many.Excluded = nil
	for i := 0; i <= MaxExcluded; i++ {
		many.Excluded = append(many.Excluded, Excluded{Glob: "x/*", Why: "w"})
	}
	bad := map[string]func(*Report){
		"unknown item":   func(r *Report) { r.Item = "secrets" },
		"short commit":   func(r *Report) { r.Commit = "0123456" },
		"upper commit":   func(r *Report) { r.Commit = strings.ToUpper(commitA) },
		"bad sha":        func(r *Report) { r.FilesSHA256 = "xyz" },
		"no read":        func(r *Report) { r.Read = nil },
		"negative read":  func(r *Report) { r.Read = intp(-1) },
		"too many":       func(r *Report) { r.Excluded = many.Excluded },
		"absolute glob":  func(r *Report) { r.Excluded = []Excluded{{Glob: "/etc/**", Why: "w"}} },
		"dotdot glob":    func(r *Report) { r.Excluded = []Excluded{{Glob: "a/..", Why: "w"}} },
		"empty segment":  func(r *Report) { r.Excluded = []Excluded{{Glob: "a//b", Why: "w"}} },
		"no why":         func(r *Report) { r.Excluded = []Excluded{{Glob: "a/**"}} },
		"no rule":        func(r *Report) { r.Rule = " " },
		"long rule":      func(r *Report) { r.Rule = strings.Repeat("r", 121) },
		"repo slash":     func(r *Report) { r.Repo = "a/b" },
		"not a time":     func(r *Report) { r.CheckedAt = "yesterday" },
		"session spaces": func(r *Report) { r.Session = "a b" },
	}
	for name, mut := range bad {
		r := good()
		mut(&r)
		if _, err := Body(r); err == nil {
			t.Errorf("%s: accepted, want refused", name)
		}
	}
}

// Origin: 2026-11-30, checkers state exclusions as globs relative to the
// repository root and the platform computes should from them with the
// checkers' syntax: `**/` is zero or more directories, `**` elsewhere crosses
// `/`, `*` and `?` do not.
func TestMatch(t *testing.T) {
	for _, c := range []struct {
		glob, name string
		want       bool
	}{
		{"vendor/**", "vendor/a.go", true},
		{"vendor/**", "vendor/x/y/z.go", true},
		{"vendor/**", "src/vendor/a.go", false},
		{"**/testdata/**", "testdata/a", true},
		{"**/testdata/**", "api/x/testdata/b/c.json", true},
		{"**/*.md", "README.md", true},
		{"**/*.md", "docs/a/b.md", true},
		{"**/*.md", "docs/a/b.mdx", false},
		{"*.go", "a.go", true},
		{"*.go", "dir/a.go", false},
		{"a/*/c", "a/b/c", true},
		{"a/*/c", "a/b/x/c", false},
		{"a/**/c", "a/c", true},
		{"a/**/c", "a/b/x/c", true},
		{"a/**/**/c", "a/c", true},
		{"file?.txt", "file1.txt", true},
		{"file?.txt", "file12.txt", false},
		{"**", "anything/at/all", true},
		{"go.mod", "go.mod", true},
		{"go.mod", "api/go.mod", false},
		{"docs/**", "docs/a/b.md", true},
		{"**/*.png", "a.png", true},
		{"**/*.png", "x/y/a.png", true},
		{"foo**", "foo/bar/baz", true},
		{"*.md", "a/b.md", false},
		{"a.b", "axb", false},
		{"[x]", "[x]", true},
	} {
		if got := Match(c.glob, c.name); got != c.want {
			t.Errorf("Match(%q, %q) = %v, want %v", c.glob, c.name, got, c.want)
		}
	}
	if n := Should([]string{"a.go", "vendor/x.go", "docs/a.md", "b/c.go"}, []Excluded{{Glob: "vendor/**"}, {Glob: "**/*.md"}}); n != 2 {
		t.Errorf("Should = %d, want 2", n)
	}
}

type fakeDB struct{ eventlog.DB }

// Origin: 2026-11-30, the measured party gives raw records only: should and
// the universe's commit come from the platform at ingest, never from the
// checker. The handler counts the injected tree less the excluded glob and
// stores the universe entry; a tree it cannot read answers 503 and records
// nothing.
func TestHandlerComputesShouldFromTheTree(t *testing.T) {
	var got map[string]any
	calls := 0
	api := API{
		DB:  func() eventlog.DB { return fakeDB{} },
		Who: func(*http.Request) (actor.Writer, error) { return actor.Writer{Actor: "thread:checker"}, nil },
		Tree: func(_ context.Context, repo, commit string) (Tree, error) {
			if repo != "bifrost-engine" || commit != commitA {
				t.Fatalf("tree of %s@%s", repo, commit)
			}
			return Tree{Files: []string{"go.mod", "main.go", "vendor/a/b.go", "vendor/c.go"}, FilesSHA256: shaB}, nil
		},
		Universe: func(context.Context) ([]UniverseRepo, error) {
			return []UniverseRepo{{Repo: "bifrost-ui", Commit: commitA}, {Repo: "bifrost-engine", Commit: commitA}}, nil
		},
		Record: func(_ context.Context, _ eventlog.DB, _ actor.Writer, body map[string]any) (int64, bool, error) {
			calls++
			got = body
			return 7, false, nil
		},
	}
	post := func(a API, body string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		a.HandleRecord(rec, httptest.NewRequest(http.MethodPost, "/api/v1/readings/checkup-coverage", strings.NewReader(body)))
		return rec
	}
	raw, _ := json.Marshal(good())
	rec := post(api, string(raw))
	if rec.Code != http.StatusCreated {
		t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
	}
	if got["platform_should"] != 2 || got["platform_tree_files"] != 4 || got["platform_tree_files_sha256"] != shaB ||
		got["platform_universe_commit"] != commitA {
		t.Fatalf("platform fields: %+v", got)
	}
	if repos, _ := got["platform_universe_repos"].([]any); len(repos) != 2 || repos[0] != "bifrost-engine" || repos[1] != "bifrost-ui" {
		t.Fatalf("universe repos sorted: %v", got["platform_universe_repos"])
	}
	if err := eventlog.CheckBody(Type, got); err != nil {
		t.Fatalf("the handler's body is refused by the register: %v", err)
	}

	broken := api
	broken.Tree = func(context.Context, string, string) (Tree, error) { return Tree{}, errors.New("gitea down") }
	if rec := post(broken, string(raw)); rec.Code != http.StatusServiceUnavailable || calls != 1 {
		t.Fatalf("unreadable tree: %d, records %d", rec.Code, calls)
	}
	noUniverse := api
	noUniverse.Universe = func(context.Context) ([]UniverseRepo, error) { return nil, errors.New("not kept") }
	if rec := post(noUniverse, string(raw)); rec.Code != http.StatusServiceUnavailable || calls != 1 {
		t.Fatalf("unreadable universe: %d, records %d", rec.Code, calls)
	}
	if rec := post(api, `{"item":"comments","extra":1}`); rec.Code != http.StatusBadRequest {
		t.Fatalf("unknown field: %d", rec.Code)
	}
	dupAPI := api
	dupAPI.Record = func(context.Context, eventlog.DB, actor.Writer, map[string]any) (int64, bool, error) {
		return 0, true, nil
	}
	if rec := post(dupAPI, string(raw)); rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "already_recorded") {
		t.Fatalf("repeat: %d %s", rec.Code, rec.Body.String())
	}
}

// Origin: 2026-11-30, the platform's own count of a repository must use the
// catalog universe's file definition, or should and the universe disagree:
// blobs (files, executables, symlinks) count, directories and submodules do
// not, and the digest is the catalog's.
func TestTreeOfCountsTheCatalogsFiles(t *testing.T) {
	tree := TreeOf(func() (Listing, error) {
		return func(context.Context, string, string) (map[string]gitread.TreeEntry, error) {
			return map[string]gitread.TreeEntry{
				"a.go": {Type: "blob"}, "d": {Type: "tree"}, "d/l": {Type: "blob"}, "sub": {Type: "commit"},
			}, nil
		}, nil
	})
	got, err := tree(context.Background(), "r", commitA)
	if err != nil || len(got.Files) != 2 || got.FilesSHA256 != gitread.FilesSHA256([]string{"d/l", "a.go"}) {
		t.Fatalf("TreeOf = %+v, %v", got, err)
	}
	none := TreeOf(func() (Listing, error) { return nil, errors.New("no Gitea") })
	if _, err := none(context.Background(), "r", commitA); err == nil {
		t.Fatal("a platform without Gitea must err")
	}
}

// Origin: 2026-11-30, the server holds this API as a field; a server built
// without it (tests) must answer 503, not panic.
func TestZeroAPIAnswers503(t *testing.T) {
	rec := httptest.NewRecorder()
	API{}.HandleRecord(rec, httptest.NewRequest(http.MethodPost, "/", strings.NewReader("{}")))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("zero API: %d", rec.Code)
	}
}

// Origin: 2026-12-01, the catalog records its own coverage items in-process;
// copying the route's steps into the server package grew the assembly layer.
// Submit is the route's path without HTTP: same platform fields, a broken
// tree is an UnavailableError and records nothing, a bad report is not.
func TestSubmitIsTheRoutesPath(t *testing.T) {
	var got map[string]any
	calls := 0
	api := API{
		DB: func() eventlog.DB { return fakeDB{} },
		Tree: func(context.Context, string, string) (Tree, error) {
			return Tree{Files: []string{"go.mod", "main.go", "vendor/a/b.go", "vendor/c.go"}, FilesSHA256: shaB}, nil
		},
		Universe: func(context.Context) ([]UniverseRepo, error) {
			return []UniverseRepo{{Repo: "bifrost-engine", Commit: commitA}}, nil
		},
		Record: func(_ context.Context, _ eventlog.DB, w actor.Writer, body map[string]any) (int64, bool, error) {
			calls++
			got = body
			if w.Actor != "service:catalog" {
				t.Fatalf("writer %q", w.Actor)
			}
			return 9, false, nil
		},
	}
	who := actor.Writer{Actor: "service:catalog"}
	id, dup, err := api.Submit(context.Background(), who, good())
	if err != nil || dup || id != 9 || got["platform_should"] != 2 || got["platform_universe_commit"] != commitA {
		t.Fatalf("Submit = %d %v %v, body %+v", id, dup, err, got)
	}
	broken := api
	broken.Tree = func(context.Context, string, string) (Tree, error) { return Tree{}, errors.New("gitea down") }
	var down UnavailableError
	if _, _, err := broken.Submit(context.Background(), who, good()); !errors.As(err, &down) || calls != 1 {
		t.Fatalf("unreadable tree: %v, records %d", err, calls)
	}
	bad := good()
	bad.Item = "nope"
	if _, _, err := api.Submit(context.Background(), who, bad); err == nil || errors.As(err, &down) || calls != 1 {
		t.Fatalf("bad report: %v, records %d", err, calls)
	}
	if _, _, err := (API{}).Submit(context.Background(), who, good()); !errors.As(err, &down) {
		t.Fatalf("zero API: %v", err)
	}
}
