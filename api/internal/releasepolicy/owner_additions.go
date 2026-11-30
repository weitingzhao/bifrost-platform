package releasepolicy

import (
	"bytes"
	"context"
	"fmt"
	"go/ast"
	"go/parser"
	"go/printer"
	"go/token"
	"strconv"
)

// A must-refuse set is a Go test file with a top-level `var cases = []T{...}`
// and `const caseCount = N`, and a test that len(cases) == caseCount. A
// change that only adds cases leaves every other declaration and every
// existing case as it was, inserts cases into the table, and raises
// caseCount by the number inserted. The proof reads the code, not the
// comments: comments are parsed out.
const (
	casesVar     = "cases"
	caseCountVar = "caseCount"
	// maxAdditionFiles bounds the per-file reads one decision makes.
	maxAdditionFiles = 10
)

// ownerAdditions splits owner-only hits into those still waiting for the
// Owner and those proved to only add cases or only move a file. A file is a
// candidate when it is under the signed owner_only_additions; a file that is
// deleted passes only paired with a new candidate file at next whose text
// adds to it, and a new file passes only as such a partner. Anything it
// cannot read or prove stays with the Owner.
func (e *Engine) ownerAdditions(ctx context.Context, pol *Policy, repo, old, next string, owner []string) (rest, passed []string) {
	candidates := pol.additionPaths(repo, owner)
	if len(candidates) == 0 || len(candidates) > maxAdditionFiles {
		return owner, nil
	}
	type texts struct {
		before, after       string
		inOld, inNext, read bool
	}
	at := map[string]texts{}
	for _, path := range candidates {
		before, inOld, err := e.d.Git.FileAt(ctx, repo, old, path)
		if err != nil {
			continue
		}
		after, inNext, err := e.d.Git.FileAt(ctx, repo, next, path)
		if err != nil {
			continue
		}
		at[path] = texts{before: before, after: after, inOld: inOld, inNext: inNext, read: true}
	}
	ok := map[string]bool{}
	var deleted, added []string
	for _, path := range candidates {
		t := at[path]
		switch {
		case !t.read:
		case t.inOld && t.inNext:
			if _, why := addOnlyCases(t.before, t.after); why == "" {
				ok[path] = true
			}
		case t.inOld:
			deleted = append(deleted, path)
		case t.inNext:
			added = append(added, path)
		}
	}
	// A move: each deleted file pairs with one new file that adds to it.
	for _, gone := range deleted {
		for _, fresh := range added {
			if ok[fresh] {
				continue
			}
			if _, why := addOnlyCases(at[gone].before, at[fresh].after); why == "" {
				ok[gone], ok[fresh] = true, true
				break
			}
		}
	}
	for _, path := range owner {
		if ok[path] {
			passed = append(passed, path)
		} else {
			rest = append(rest, path)
		}
	}
	return rest, passed
}

// addOnlyCases is "" when after is before with must-refuse cases inserted
// into its cases table and caseCount raised by exactly as many; added is
// that number. Otherwise why names the first difference that is not one.
func addOnlyCases(before, after string) (added int, why string) {
	fset := token.NewFileSet()
	a, err := parser.ParseFile(fset, "before.go", before, parser.SkipObjectResolution)
	if err != nil {
		return 0, "the old file does not parse: " + err.Error()
	}
	b, err := parser.ParseFile(fset, "after.go", after, parser.SkipObjectResolution)
	if err != nil {
		return 0, "the new file does not parse: " + err.Error()
	}
	if a.Name.Name != b.Name.Name {
		return 0, "the package changed"
	}
	if len(a.Decls) != len(b.Decls) {
		return 0, fmt.Sprintf("%d top-level declarations became %d", len(a.Decls), len(b.Decls))
	}
	countBefore, countAfter, haveCount := 0, 0, false
	for i := range a.Decls {
		x, y := a.Decls[i], b.Decls[i]
		if text(fset, x) == text(fset, y) {
			continue
		}
		if n0, ok0 := intConst(x, caseCountVar); ok0 {
			n1, ok1 := intConst(y, caseCountVar)
			if !ok1 {
				return 0, "caseCount is no longer an integer constant"
			}
			countBefore, countAfter, haveCount = n0, n1, true
			continue
		}
		t0, elts0, ok0 := table(x)
		t1, elts1, ok1 := table(y)
		if !ok0 || !ok1 || text(fset, t0) != text(fset, t1) {
			return 0, fmt.Sprintf("top-level declaration %d changed and is not caseCount or the cases table", i+1)
		}
		n, why := insertedOnly(fset, elts0, elts1)
		if why != "" {
			return 0, why
		}
		added += n
	}
	if added == 0 && !haveCount {
		return 0, ""
	}
	if !haveCount {
		return 0, fmt.Sprintf("%d cases were added and caseCount did not change", added)
	}
	if countAfter-countBefore != added {
		return 0, fmt.Sprintf("caseCount went %d -> %d and %d cases were added", countBefore, countAfter, added)
	}
	return added, ""
}

// insertedOnly is the number of elements in after that are not in before,
// when before's elements appear in after unchanged and in order.
func insertedOnly(fset *token.FileSet, before, after []ast.Expr) (int, string) {
	j := 0
	for i, x := range before {
		want := text(fset, x)
		for j < len(after) && text(fset, after[j]) != want {
			j++
		}
		if j == len(after) {
			return 0, fmt.Sprintf("case %d of the old table is changed or dropped", i+1)
		}
		j++
	}
	return len(after) - len(before), ""
}

// intConst is the value of `const <name> = <int>` when decl is exactly that.
func intConst(decl ast.Decl, name string) (int, bool) {
	spec, ok := single(decl, token.CONST, name)
	if !ok || spec.Type != nil || len(spec.Values) != 1 {
		return 0, false
	}
	lit, ok := spec.Values[0].(*ast.BasicLit)
	if !ok || lit.Kind != token.INT {
		return 0, false
	}
	n, err := strconv.Atoi(lit.Value)
	return n, err == nil
}

// table is the type and elements of `var cases = []T{...}` when decl is
// exactly that.
func table(decl ast.Decl) (ast.Expr, []ast.Expr, bool) {
	spec, ok := single(decl, token.VAR, casesVar)
	if !ok || spec.Type != nil || len(spec.Values) != 1 {
		return nil, nil, false
	}
	lit, ok := spec.Values[0].(*ast.CompositeLit)
	if !ok {
		return nil, nil, false
	}
	if _, slice := lit.Type.(*ast.ArrayType); !slice {
		return nil, nil, false
	}
	return lit.Type, lit.Elts, true
}

// single is decl's one spec when decl is a tok declaration of exactly name.
func single(decl ast.Decl, tok token.Token, name string) (*ast.ValueSpec, bool) {
	g, ok := decl.(*ast.GenDecl)
	if !ok || g.Tok != tok || len(g.Specs) != 1 {
		return nil, false
	}
	spec, ok := g.Specs[0].(*ast.ValueSpec)
	if !ok || len(spec.Names) != 1 || spec.Names[0].Name != name {
		return nil, false
	}
	return spec, true
}

// text prints a node without comments, the form two declarations are compared in.
func text(fset *token.FileSet, node ast.Node) string {
	var buf bytes.Buffer
	if err := (&printer.Config{Mode: printer.RawFormat}).Fprint(&buf, fset, node); err != nil {
		return "unprintable: " + err.Error()
	}
	return buf.String()
}
