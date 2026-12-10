package testscope

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func put(t *testing.T, root, path, body string) {
	t.Helper()
	p := filepath.Join(root, path)
	if e := os.MkdirAll(filepath.Dir(p), 0755); e != nil {
		t.Fatal(e)
	}
	if e := os.WriteFile(p, []byte(body), 0644); e != nil {
		t.Fatal(e)
	}
}
func fixture(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	put(t, root, "go.mod", "module example.org/api\n\ngo 1.25.0\n")
	for i := 0; i < 20; i++ {
		put(t, root, fmt.Sprintf("p%d/p.go", i), fmt.Sprintf("package p%d\nconst X=1\n", i))
	}
	put(t, root, "consumer/c.go", "package consumer\nimport _ \"example.org/api/p0\"\n")
	put(t, root, "testconsumer/c.go", "package testconsumer\n")
	put(t, root, "testconsumer/c_test.go", "package testconsumer_test\nimport _ \"example.org/api/p0\"\n")
	put(t, root, "helpers/h.go", "package sharedtestutil\n")
	put(t, root, "othertest/h.go", "package sharedtest\n")
	return root
}
func TestFullTriggers(t *testing.T) {
	root := fixture(t)
	for _, tc := range []struct{ line, why string }{
		{"M\tapi/go.mod", "module dependencies"}, {"M\tapi/go.sum", "module dependencies"}, {"A\tapi/internal/agentrt/migrations/x.sql", "protected path"}, {"M\tapi/internal/testscope/x.go", "protected path"}, {"M\tapi/cmd/testscope/main.go", "protected path"}, {"M\tscripts/ci/test_api_scoped.sh", "selector script"}, {"M\tapi/helpers/h.go", "shared test helper"}, {"M\tapi/othertest/h.go", "shared test helper"}, {"M\tapi/helpers/readme.md", "shared test helper"}, {"D\tapi/gone/x.go", "unresolved"}, {"R100\tapi/gone/x.go\tapi/p0/new.go", "unresolved"}, {"bad", "change list error"}} {
		t.Run(tc.line, func(t *testing.T) {
			r := SelectChanges(root, strings.NewReader(tc.line))
			if r.Scope != "full" || !strings.Contains(r.Why, tc.why) {
				t.Fatalf("%+v", r)
			}
		})
	}
	if r := SelectChanges(filepath.Join(root, "absent"), strings.NewReader("")); r.Scope != "full" || !strings.Contains(r.Why, "graph error") {
		t.Fatalf("%+v", r)
	}
}
func TestDependentsAndGuards(t *testing.T) {
	root := fixture(t)
	put(t, root, "guard/g.go", "package guard\n")
	put(t, root, "guard/g_test.go", "package guard\nimport (\"path/filepath\";\"testing\")\nfunc TestTree(t *testing.T){filepath.WalkDir(\".\",nil)}\n")
	r := SelectChanges(root, strings.NewReader("M\tapi/p0/p.go"))
	if r.Scope != "incremental" {
		t.Fatalf("%+v", r)
	}
	for _, p := range []string{"p0", "consumer", "testconsumer"} {
		if !strings.Contains(r.Packages, "example.org/api/"+p) {
			t.Fatalf("missing %s: %+v", p, r)
		}
	}
	if r.GuardPackages != "example.org/api/guard" || r.GuardRun != "^(TestTree)$" {
		t.Fatalf("guards: %+v", r)
	}
	r = SelectChanges(root, strings.NewReader("D\tapi/p0/old.go"))
	if r.Scope != "incremental" {
		t.Fatalf("resolved deleted file: %+v", r)
	}
}
func TestStoreSelection(t *testing.T) {
	root := fixture(t)
	dir := "internal/agentrt/store/"
	put(t, root, dir+"alpha.go", "package store\nimport _ \"example.org/api/p0\"\nfunc Alpha(){}\n")
	put(t, root, dir+"beta.go", "package store\nfunc Beta(){}\n")
	for name, body := range map[string]string{
		"alpha_test.go":         "package store_test\nimport \"testing\"\nfunc TestName(t *testing.T){}",
		"reference_test.go":     "package store_test\nimport (\"testing\";s \"example.org/api/internal/agentrt/store\")\nfunc TestRef(t *testing.T){s.Alpha()}",
		"beta_internal_test.go": "package store\nimport \"testing\"\nfunc TestBeta(t *testing.T){Beta()}",
		"other_test.go":         "package store\nimport \"testing\"\nfunc TestOther(t *testing.T){}\nfunc TestOther2(t *testing.T){}",
		"export_test.go":        "package store\nvar Exported=Alpha",
	} {
		put(t, root, dir+name, body)
	}
	for _, tc := range []struct{ file, want string }{{"alpha.go", "^(TestName|TestRef)$"}, {"beta.go", "^(TestBeta)$"}, {"reference_test.go", "^(TestRef)$"}, {"export_test.go", ""}} {
		t.Run(tc.file, func(t *testing.T) {
			r := SelectChanges(root, strings.NewReader("M\tapi/"+dir+tc.file))
			if r.Scope != "incremental" || r.StoreRun != tc.want {
				t.Fatalf("%+v", r)
			}
		})
	}
	r := SelectChanges(root, strings.NewReader("M\tapi/p0/p.go"))
	if r.StoreRun != "^(TestName|TestRef)$" {
		t.Fatalf("dependency: %+v", r)
	}
	put(t, root, "middle/m.go", "package middle\nimport _ \"example.org/api/p0\"\n")
	put(t, root, dir+"alpha.go", "package store\nimport _ \"example.org/api/middle\"\nfunc Alpha(){}\n")
	r = SelectChanges(root, strings.NewReader("M\tapi/p0/p.go"))
	if r.StoreRun != "^(TestName|TestRef)$" {
		t.Fatalf("transitive dependency: %+v", r)
	}
	r = SelectChanges(root, strings.NewReader("M\tapi/"+dir+"alpha.go\nM\tapi/"+dir+"beta.go"))
	if r.StoreRun != "" {
		t.Fatalf("store cap: %+v", r)
	}
	// A package only a store test imports selects that test file's tests, not
	// every external test that imports the store package itself.
	put(t, root, "reached/r.go", "package reached\nimport _ \"example.org/api/p5\"\n")
	put(t, root, dir+"gamma_test.go", "package store_test\nimport (\"testing\";_ \"example.org/api/reached\";_ \"example.org/api/internal/agentrt/store\")\nfunc TestGamma(t *testing.T){}")
	r = SelectChanges(root, strings.NewReader("M\tapi/p5/p.go"))
	if r.Scope != "incremental" || r.StoreRun != "^(TestGamma)$" {
		t.Fatalf("test-only dependency: %+v", r)
	}
	// A helper file with no tests selects the tests that use its names; its
	// blank identifier (var _ I = ...) names nothing.
	put(t, root, "reached6/r.go", "package reached6\nimport _ \"example.org/api/p6\"\nconst Y=1\n")
	put(t, root, dir+"helper_test.go", "package store_test\nimport r \"example.org/api/reached6\"\nvar _ = r.Y\nfunc useHelper() int { return r.Y }\n")
	put(t, root, dir+"delta_test.go", "package store_test\nimport \"testing\"\nfunc TestDelta(t *testing.T){ _ = useHelper() }")
	r = SelectChanges(root, strings.NewReader("M\tapi/p6/p.go"))
	if r.Scope != "incremental" || r.StoreRun != "^(TestDelta)$" {
		t.Fatalf("helper file: %+v", r)
	}
}

// Every walking test file is automatically guarded, even when the walk is in a helper.
func TestRepositoryWalkingTestsAreGuarded(t *testing.T) {
	g, e := load("../..")
	if e != nil {
		t.Fatal(e)
	}
	set, e := guards(g)
	if e != nil {
		t.Fatal(e)
	}
	for name, p := range g.packages {
		entries, e := os.ReadDir(p.Dir)
		if e != nil {
			t.Fatal(e)
		}
		for _, v := range entries {
			if !strings.HasSuffix(v.Name(), "_test.go") {
				continue
			}
			f, e := parser.ParseFile(token.NewFileSet(), filepath.Join(p.Dir, v.Name()), nil, 0)
			if e != nil {
				t.Fatal(e)
			}
			if walks(f) && set[name] == nil {
				t.Errorf("walking tests in %s are not guarded", v.Name())
			}
		}
	}
	for p, names := range ExplicitGuards {
		q := g.packages[g.prefix+"/"+p]
		if q == nil {
			t.Errorf("missing explicit package %s", p)
			continue
		}
		for _, n := range names {
			found := false
			entries, _ := os.ReadDir(q.Dir)
			for _, v := range entries {
				if strings.HasSuffix(v.Name(), "_test.go") {
					f, e := parser.ParseFile(token.NewFileSet(), filepath.Join(q.Dir, v.Name()), nil, 0)
					if e != nil {
						t.Fatal(e)
					}
					for _, test := range testNames(f) {
						if test == n {
							found = true
						}
					}
				}
			}
			if !found {
				t.Errorf("missing explicit guard %s.%s", p, n)
			}
		}
	}
}

func TestHistoryFallbacks(t *testing.T) {
	root := t.TempDir()
	run := func(args ...string) string {
		t.Helper()
		b, e := command(root, args...)
		if e != nil {
			t.Fatal(e)
		}
		return strings.TrimSpace(string(b))
	}
	run("git", "init", "-q")
	commit := func() string {
		run("git", "-c", "user.name=Test", "-c", "user.email=test@example.org", "commit", "-q", "--allow-empty", "-m", "test")
		return run("git", "rev-parse", "HEAD")
	}
	base := commit()
	head := commit()
	if r := Select(root, "missing", head); r.Why != "unreadable base" {
		t.Fatalf("%+v", r)
	}
	if r := Select(root, head, base); r.Why != "base is not an ancestor of head" {
		t.Fatalf("%+v", r)
	}
}

func TestParseChanges(t *testing.T) {
	for _, tc := range []struct {
		in    string
		count int
		bad   bool
	}{{"M\tapi/a file.go\n", 1, false}, {"R100\tapi/old.go\tapi/new.go", 1, false}, {"", 0, false}, {"R100\tapi/one.go", 0, true}, {"M\t\"quoted.go\"", 0, true}} {
		v, e := ParseChanges(strings.NewReader(tc.in))
		if (e != nil) != tc.bad || (!tc.bad && len(v) != tc.count) {
			t.Fatalf("%q: %v %v", tc.in, v, e)
		}
	}
}

func TestTestNames(t *testing.T) {
	f, e := parser.ParseFile(token.NewFileSet(), "names_test.go", `package p
func Test(t *testing.T){}
func TestA(t *testing.T){}
func TestMain(m *testing.M){}
func Testhelper(){}
func (x T) TestMethod(){}
`, 0)
	if e != nil {
		t.Fatal(e)
	}
	if got := strings.Join(testNames(f), ","); got != "Test,TestA" {
		t.Fatal(got)
	}
}

// 2026-11-20 (decoupling acceptance item 8, 66c73531): a test that walks the
// tree through a helper in another test file is a guard too. Positive control:
// the test that calls no walker is not named.
func TestATestThatWalksThroughAHelperIsAGuard(t *testing.T) {
	parse := func(src string) *ast.File {
		f, err := parser.ParseFile(token.NewFileSet(), "x_test.go", src, 0)
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	helper := parse(`package p
import ("io/fs"; "path/filepath"; "testing")
func readAll(t *testing.T) { _ = filepath.WalkDir(".", func(string, fs.DirEntry, error) error { return nil }) }
func TestOwners(t *testing.T) { readAll(t) }`)
	user := parse(`package p
import "testing"
func files(t *testing.T) { readAll(t) }
func TestReach(t *testing.T) { files(t) }
func TestPlain(t *testing.T) {}`)
	got := walkingTests([]*ast.File{helper, user})
	if strings.Join(got, ",") != "TestOwners,TestReach" {
		t.Fatalf("walking tests = %v, want TestOwners and TestReach (not TestPlain)", got)
	}
}

// Origin: 2026-11-25. c5493494 added two functions to api/internal/server; codeguard's
// TestAssemblyOnlyShrinks counts them by globbing and parsing that directory, which the
// guard scan did not see as a walk, so the incremental run left it out and the full run
// of 5092a68b went red. Listing a directory and parsing its Go source is a walk; listing
// alone (testdata) or parsing one named file is not.
func TestListingAndParsingGoSourceIsAWalk(t *testing.T) {
	parse := func(src string) *ast.File {
		f, err := parser.ParseFile(token.NewFileSet(), "x_test.go", src, 0)
		if err != nil {
			t.Fatal(err)
		}
		return f
	}
	reads := parse(`package p
import ("go/parser"; "go/token"; "path/filepath"; "testing")
func count(dir string) int { files, _ := filepath.Glob(filepath.Join(dir, "*.go")); for _, f := range files { parser.ParseFile(token.NewFileSet(), f, nil, 0) }; return len(files) }
func TestShrinks(t *testing.T) { count("../../server") }`)
	if !walks(reads) {
		t.Fatal("globbing and parsing Go source is not seen as a walk")
	}
	if got := walkingTests([]*ast.File{reads}); strings.Join(got, ",") != "TestShrinks" {
		t.Fatalf("walking tests = %v, want TestShrinks", got)
	}
	// Positive controls: listing testdata alone, and parsing one named file, stay narrow.
	listOnly := parse(`package p
import ("os"; "testing")
func TestFixtures(t *testing.T) { os.ReadDir("testdata") }`)
	parseOne := parse(`package p
import ("go/parser"; "go/token"; "testing")
func TestOne(t *testing.T) { parser.ParseFile(token.NewFileSet(), "x.go", nil, 0) }`)
	if walks(listOnly) || walks(parseOne) {
		t.Fatal("a test that only lists testdata or parses one named file was taken for a walk")
	}
}

// Origin: 2026-12-10. c0c499b21 changed only config/domain-ownership.json; its landing run selected no
// package for it, and main's unit run was red in api/internal/server, whose tests read that file.
func TestAChangedFileOutsideTheModuleSelectsThePackagesThatDeclareIt(t *testing.T) {
	repo := t.TempDir()
	root := filepath.Join(repo, "api")
	put(t, root, "go.mod", "module example.org/api\n\ngo 1.25.0\n")
	for _, p := range []string{"file", "tree", "all", "plain"} {
		put(t, root, p+"/p.go", "package "+p+"\n")
	}
	if r := SelectChanges(root, strings.NewReader("M\tconfig/a.json")); r.Scope != "full" || !strings.Contains(r.Why, "declared inputs error") {
		t.Fatalf("no bifrost.units.yaml: %+v", r)
	}
	put(t, repo, "bifrost.units.yaml", `version: 1
modules:
  - name: api
    kind: go
    root: api
    tasks: {test: {per: package}}
    inputs:
      api/file: ["api/file", "config/a.json"]
      api/tree: ["scripts", "api"]
      api/all: ["."]
      api/gone: ["config"]
`)
	for line, want := range map[string]string{
		"M\tconfig/a.json":                    "example.org/api/all example.org/api/file",
		"D\tscripts/ci/x.sh":                  "example.org/api/all example.org/api/tree",
		"R100\tconfig/a.json\tscripts/a.json": "example.org/api/all example.org/api/file example.org/api/tree",
		"M\tconfig/a.json.bak":                "example.org/api/all",
		"M\tapi/plain/p.go":                   "example.org/api/plain",
	} {
		if r := SelectChanges(root, strings.NewReader(line)); r.Scope != "incremental" || r.Packages != want || (r.Fresh != want) != strings.HasPrefix(line, "M\tapi/") {
			t.Errorf("%s: %+v, want %s", line, r, want)
		}
	}
}

// The same change on the real tree: positive control, without outsideReaders server is only a guard.
func TestTheOwnershipTableSelectsTheServerPackage(t *testing.T) {
	r := SelectChanges("../..", strings.NewReader("M\tconfig/domain-ownership.json"))
	const server = "github.com/weitingzhao/bifrost-platform/api/internal/server"
	if r.Scope != "incremental" || !strings.Contains(" "+r.Packages+" ", " "+server+" ") {
		t.Fatalf("%+v", r)
	}
}
