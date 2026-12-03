package ciconfig

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

func TestFrontendGroupsAreComputedFromTheCommit(t *testing.T) {
	files := map[string]string{
		"bifrost.units.yaml": "version: 1\nmodules:\n  - name: web\n    root: web\n    needs: [\"config/domain-ownership.json\"]\n    tasks: {test: {}, build: {}}\n",
		"web/src/a.ts":       "import './b/b'", "web/src/b/b.ts": "export const b = 1",
	}
	own := Ownership{Domains: []string{"plan"}, Status: "assigned", Basis: "source audit"}
	d := ownershipFile{Version: 1, Domains: []Domain{{ID: "plan", Name: "Planning"}}, Default: own, Frontend: &frontendDeclaration{Root: "web/src", Groups: map[string]Ownership{"web/src": own, "web/src/b": own}}}
	raw, _ := json.Marshal(d)
	files[OwnershipPath] = string(raw)
	read := func() Answer {
		v, err := Read(context.Background(), scopeTrees(t, map[string]map[string]string{"c": files}), "r", "c")
		if err != nil {
			t.Fatal(err)
		}
		return v
	}
	got := read()
	if got.Domains == nil || got.Domains.Frontend == nil {
		t.Fatalf("%+v", got)
	}
	f := got.Domains.Frontend
	if f.Files != 2 || !f.InventoryComplete || f.Module != "web" || len(f.Tasks) != 2 || len(got.Domains.SharedTasks) != 2 || f.Groups[0].Imports[0] != "web/src/b" {
		t.Fatalf("%+v", f)
	}
	// A file added in the commit is in the answer without regenerating anything.
	files["web/src/new.ts"] = "export const added=1"
	got = read()
	if got.Domains == nil || got.Domains.Frontend == nil || got.Domains.Frontend.Files != 3 {
		t.Fatalf("added file: %+v", got.Domains)
	}
	delete(files, "web/src/b/b.ts")
	got = read()
	if got.Domains == nil || got.Domains.Frontend != nil || !strings.Contains(got.Domains.FrontendNote, "no files") || len(got.Modules) != 1 {
		t.Fatalf("an empty declared group leaves a note and keeps the execution config: %+v", got)
	}
}

// Origin: 2026-11-18, the console's file groups moved out of the ownership
// table so that Go package rows stop running its tests. The file wins over a
// declaration left in the table; the test above is the control without one.
func TestFrontendDeclarationComesFromTheConsoleFile(t *testing.T) {
	files := map[string]string{
		"bifrost.units.yaml": "version: 1\nmodules:\n  - name: web\n    root: web\n    tasks: {test: {}, build: {}}\n",
		"web/src/a.ts":       "export const a = 1",
	}
	own := Ownership{Domains: []string{"plan"}, Status: "assigned", Basis: "source audit"}
	decl := frontendDeclaration{Root: "web/src", Groups: map[string]Ownership{"web/src": own}}
	raw, _ := json.Marshal(ownershipFile{Version: 1, Domains: []Domain{{ID: "plan", Name: "Planning"}}, Default: own})
	files[OwnershipPath] = string(raw)
	raw, _ = json.Marshal(map[string]any{"frontend": decl})
	files[ConsoleOwnershipPath] = string(raw)
	got, err := Read(context.Background(), scopeTrees(t, map[string]map[string]string{"c": files}), "r", "c")
	if err != nil {
		t.Fatal(err)
	}
	if got.Domains == nil || got.Domains.Frontend == nil || got.Domains.Frontend.Root != "web/src" {
		t.Fatalf("frontend not read from the console file: %+v", got.Domains)
	}
	files[ConsoleOwnershipPath] = "{"
	got, err = Read(context.Background(), scopeTrees(t, map[string]map[string]string{"c": files}), "r", "c")
	if err != nil || got.Domains == nil || got.Domains.Frontend != nil || got.Domains.FrontendNote == "" {
		t.Fatalf("a broken file must leave a note: %+v, %v", got.Domains, err)
	}
}

// Origin: 2026-12-03, the generated console/domain-inventory.json was the
// file most often changed on platform main (81 commits in 3 days) and made
// unrelated landings collide; the groups are now computed here with the
// generator's rules (LANE-CI-INVENTORY). Each case is a form the generator's
// TypeScript parser reads one way and a word scan would read another.
func TestScanSpecifiersReadsModuleSpecifiersOnly(t *testing.T) {
	src := "import a from './a'\nimport type { B } from \"./b\"\nimport './side.css'\nexport * from './c'\nexport { d } from '@/d'\n" +
		"import {\n  e,\n  f,\n} from './ef'\n" +
		"const lazy = () => import('./lazy')\nconst r = require('./req')\n" +
		"// import x from './commented'\n/* export * from './block' */\nconst s = \"import y from './in-string'\"\n" +
		"const tpl = `${a} from './in-template' ${`nested ${b}`}`\nconst re = /from '.\\/in-regex'/\n" +
		"type T = import('./type-only').T\nlet u: typeof import('./typeof-only')\nobj.require('./method')\n" +
		"const el = <p>it's from 'jsx' text</p>\nconst late = import('./after-jsx')\n"
	got, non := scanSpecifiers(src)
	want := []string{"./a", "./b", "./side.css", "./c", "@/d", "./ef", "./lazy", "./req", "./after-jsx"}
	if strings.Join(got, ",") != strings.Join(want, ",") || non {
		t.Fatalf("got %q non=%v, want %q", got, non, want)
	}
	if _, non = scanSpecifiers("const m = import(name)\n"); !non {
		t.Fatal("import(name) is a non-literal import")
	}
	if _, non = scanSpecifiers("const m = import(`./${name}`)\n"); !non {
		t.Fatal("a template argument is a non-literal import, as in the generator")
	}
}

// Control of the case above: a trailing slash keeps node's join, so "./b/"
// does not find b.ts beside it (path.Join alone would).
func TestJoinSpecifierKeepsTheTrailingSlash(t *testing.T) {
	if got := joinSpecifier("web/src", "./b/"); got != "web/src/b/" {
		t.Fatal(got)
	}
	if got := joinSpecifier("web/src/x", "../y"); got != "web/src/y" {
		t.Fatal(got)
	}
}
