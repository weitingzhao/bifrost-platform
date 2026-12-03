package ciconfig

import (
	"fmt"
	"path"
	"regexp"
	"sort"
	"strings"
	"sync"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// The frontend's file groups are computed from the commit's tree here, not
// read from a generated file in the repository: that file changed with every
// console file added or moved and made unrelated landings collide
// (LANE-CI-INVENTORY). The rules are those of the TypeScript generator it
// replaces (console/scripts/frontend-domain-map.mjs):
//   - a file belongs to the longest declared group path that is it or holds it;
//   - a module specifier is the string of an import or export ... from, a
//     side-effect import, or the one string argument of import() or require();
//     any other argument to those two is a "non-literal import";
//   - a specifier not starting with "." or "@/" is external; "@/" is the root;
//   - it resolves to the first of base, base+ext, base/index.* in the root;
//     outside the root, to a file of the repository (an input); else unresolved.

var (
	frontendSource = regexp.MustCompile(`\.[cm]?[jt]sx?$`)
	frontendTest   = regexp.MustCompile(`/(?:__tests__|__fixtures__)/|\.(?:test|spec)\.[cm]?[jt]sx?$`)
	frontendExts   = []string{"", ".ts", ".tsx", ".js", ".jsx", ".json", ".d.ts", ".mjs", "/index.ts", "/index.tsx", "/index.js"}
)

// frontendReaders is how many source files are read at once: on a cold blob
// cache each is one Gitea request (see gitread.Prefetch).
const frontendReaders = 12

func buildFrontend(t *unitplan.Tree, d *frontendDeclaration) ([]FrontendGroup, error) {
	var files []string
	for _, e := range t.Walk(d.Root) {
		if !e.Dir {
			files = append(files, e.Path)
		}
	}
	if len(files) == 0 {
		return nil, fmt.Errorf("frontend root has no files: %s", d.Root)
	}
	all := map[string]bool{}
	for _, f := range files {
		all[f] = true
	}
	paths := make([]string, 0, len(d.Groups))
	for p := range d.Groups {
		paths = append(paths, p)
	}
	sort.Slice(paths, func(i, j int) bool {
		if len(paths[i]) != len(paths[j]) {
			return len(paths[i]) > len(paths[j])
		}
		return paths[i] < paths[j]
	})
	owner := func(file string) string {
		for _, p := range paths {
			if file == p || strings.HasPrefix(file, p+"/") {
				return p
			}
		}
		return ""
	}
	type group struct {
		files                                                 []string
		imports, tests, external, sources, testIn, unresolved map[string]bool
	}
	groups := map[string]*group{}
	for _, p := range paths {
		groups[p] = &group{imports: map[string]bool{}, tests: map[string]bool{}, external: map[string]bool{}, sources: map[string]bool{}, testIn: map[string]bool{}, unresolved: map[string]bool{}}
	}
	var sources []string
	for _, f := range files {
		g := groups[owner(f)]
		if g == nil {
			return nil, fmt.Errorf("frontend file has no source group: %s", f)
		}
		g.files = append(g.files, f)
		if frontendSource.MatchString(f) {
			sources = append(sources, f)
		}
	}
	specs, err := readSpecifiers(t, sources)
	if err != nil {
		return nil, err
	}
	for _, f := range sources {
		g, test := groups[owner(f)], frontendTest.MatchString(f)
		if specs[f].nonLiteral {
			g.unresolved[f+": non-literal import"] = true
		}
		for _, spec := range specs[f].list {
			if !strings.HasPrefix(spec, ".") && !strings.HasPrefix(spec, "@/") {
				g.external[spec] = true
				continue
			}
			base := d.Root + "/" + strings.TrimPrefix(spec, "@/")
			if !strings.HasPrefix(spec, "@/") {
				base = joinSpecifier(path.Dir(f), spec)
			}
			found := ""
			for _, ext := range frontendExts {
				if all[base+ext] {
					found = base + ext
					break
				}
			}
			if found == "" {
				input := ""
				for _, ext := range frontendExts {
					p := base + ext
					if e, ok := t.Lookup(p); ok && !e.Dir && !strings.HasPrefix(p, "../") {
						input = p
						break
					}
				}
				if input != "" {
					if test {
						g.testIn[input] = true
					} else {
						g.sources[input] = true
					}
				} else {
					g.unresolved[f+": "+spec] = true
				}
				continue
			}
			if target := owner(found); target != owner(f) {
				if test {
					g.tests[target] = true
				} else {
					g.imports[target] = true
				}
			}
		}
	}
	keys := func(m map[string]bool) []string {
		out := make([]string, 0, len(m))
		for k := range m {
			out = append(out, k)
		}
		sort.Strings(out)
		return out
	}
	out := make([]FrontendGroup, 0, len(paths))
	for _, p := range paths {
		g := groups[p]
		if len(g.files) == 0 {
			return nil, fmt.Errorf("declared frontend group has no files: %s", p)
		}
		out = append(out, FrontendGroup{Path: p, Files: g.files, Imports: keys(g.imports), TestImports: keys(g.tests),
			ExternalImports: keys(g.external), SourceInputs: keys(g.sources), TestInputs: keys(g.testIn), UnresolvedImports: keys(g.unresolved)})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Path < out[j].Path })
	return out, nil
}

// joinSpecifier is node's path.posix.normalize(path.posix.join(dir, spec)):
// unlike path.Join it keeps a trailing slash, so "./b/" never finds b.ts.
func joinSpecifier(dir, spec string) string {
	p := path.Join(dir, spec)
	if strings.HasSuffix(spec, "/") && p != "/" {
		p += "/"
	}
	return p
}

type fileSpecifiers struct {
	list       []string
	nonLiteral bool
}

func readSpecifiers(t *unitplan.Tree, files []string) (map[string]fileSpecifiers, error) {
	out := make(map[string]fileSpecifiers, len(files))
	var mu sync.Mutex
	var first error
	next := make(chan string)
	var wg sync.WaitGroup
	for i := 0; i < frontendReaders; i++ {
		wg.Add(1)
		go func() {
			defer safego.Recover("ciconfig-frontend-read")
			defer wg.Done()
			for f := range next {
				raw, err := t.ReadFile(f)
				mu.Lock()
				if err != nil && first == nil {
					first = fmt.Errorf("frontend file unreadable: %s: %w", f, err)
				}
				if err == nil {
					list, non := scanSpecifiers(string(raw))
					out[f] = fileSpecifiers{list: list, nonLiteral: non}
				}
				mu.Unlock()
			}
		}()
	}
	for _, f := range files {
		next <- f
	}
	close(next)
	wg.Wait()
	return out, first
}

// jsToken is one token of the light lexer below: an identifier or keyword, a
// string literal (value unquoted), or one punctuation character.
type jsToken struct {
	kind byte // 'i' identifier, 's' string, 't' template, 'p' punctuation
	text string
}

// scanSpecifiers lists the module specifiers of one JS/TS source in order,
// and whether an import() or require() call has another argument than one
// string. It is a lexer, not a parser: comments, strings, templates and
// regular expressions are skipped so that the words inside them are not read
// as code. A quote or slash it misreads (JSX text such as "it's") ends at the
// line's end, as JS strings and regular expressions do.
func scanSpecifiers(src string) ([]string, bool) {
	toks := lexJS(src)
	var out []string
	non := false
	prevDot := func(i int) bool { return i > 0 && toks[i-1].kind == 'p' && toks[i-1].text == "." }
	for i, tk := range toks {
		if tk.kind != 'i' || prevDot(i) {
			continue
		}
		switch tk.text {
		case "from":
			if i+1 < len(toks) && toks[i+1].kind == 's' && i > 0 && fromFollows(toks[i-1]) {
				out = append(out, toks[i+1].text)
			}
		case "import":
			if i+1 >= len(toks) {
				continue
			}
			n := toks[i+1]
			if n.kind == 's' {
				out = append(out, n.text)
			} else if n.kind == 'p' && n.text == "(" && !importType(toks, i) {
				if lit, ok := callLiteral(toks, i+1); ok {
					out = append(out, lit)
				} else {
					non = true
				}
			}
		case "require":
			if i+1 < len(toks) && toks[i+1].kind == 'p' && toks[i+1].text == "(" && !(i > 0 && toks[i-1].kind == 'i' && toks[i-1].text == "function") {
				if lit, ok := callLiteral(toks, i+1); ok {
					out = append(out, lit)
				} else {
					non = true
				}
			}
		}
	}
	return out, non
}

// fromFollows says the token before "from" can end an import or export
// clause: a name, "}" or "*" (import x from, import {a} from, export * from).
func fromFollows(prev jsToken) bool {
	return prev.kind == 'i' || (prev.kind == 'p' && (prev.text == "}" || prev.text == "*"))
}

// importType says import( at i is TypeScript's import type (typeof import('x'),
// import('x').T in a type), which the generator does not count as a call: it
// is preceded by typeof, or by a type position (":" , "<", "|", "&", ",")
// and followed by ").".
func importType(toks []jsToken, i int) bool {
	if i > 0 && toks[i-1].kind == 'i' && toks[i-1].text == "typeof" {
		return true
	}
	if i+4 < len(toks) && toks[i+2].kind == 's' && toks[i+3].text == ")" && toks[i+4].text == "." && i > 0 {
		p := toks[i-1]
		if p.kind == 'p' && strings.Contains(":<|&,=[", p.text) {
			return !(p.text == "=" && !typeAlias(toks, i-1))
		}
	}
	return false
}

// typeAlias says the "=" at i is that of a type alias: type Name<...> = .
func typeAlias(toks []jsToken, i int) bool {
	depth := 0
	for j := i - 1; j >= 0 && j > i-40; j-- {
		switch {
		case toks[j].text == ">":
			depth++
		case toks[j].text == "<":
			depth--
		case depth == 0 && toks[j].kind == 'i' && j > 0 && toks[j-1].kind == 'i' && toks[j-1].text == "type":
			return true
		case depth == 0 && toks[j].kind != 'i':
			return false
		}
	}
	return false
}

// callLiteral is the argument of the call whose "(" is at i when it is exactly
// one string literal.
func callLiteral(toks []jsToken, i int) (string, bool) {
	if i+2 < len(toks) && toks[i+1].kind == 's' && toks[i+2].kind == 'p' && toks[i+2].text == ")" {
		return toks[i+1].text, true
	}
	return "", false
}

func lexJS(src string) []jsToken {
	var toks []jsToken
	n := len(src)
	// regexOK says a "/" here starts a regular expression, not a division.
	regexOK := func() bool {
		if len(toks) == 0 {
			return true
		}
		p := toks[len(toks)-1]
		switch p.kind {
		case 's', 't':
			return false
		case 'i':
			switch p.text {
			case "return", "typeof", "case", "do", "else", "in", "of", "new", "delete", "void", "throw", "instanceof", "yield", "await":
				return true
			}
			return false
		}
		return p.text != ")" && p.text != "]" && p.text != "}"
	}
	// braces tracks, for each open "{", whether it opened a template's ${.
	var braces []bool
	var template func(i int) int
	// template reads a template body from i (after ` or the } of a ${...})
	// to its closing backtick, or to a "${", which it pushes.
	template = func(i int) int {
		for i < n {
			switch src[i] {
			case '\\':
				i += 2
				continue
			case '`':
				return i + 1
			case '$':
				if i+1 < n && src[i+1] == '{' {
					braces = append(braces, true)
					return i + 2
				}
			}
			i++
		}
		return n
	}
	for i := 0; i < n; {
		c := src[i]
		switch {
		case c == ' ' || c == '\t' || c == '\n' || c == '\r':
			i++
		case c == '/' && i+1 < n && src[i+1] == '/':
			for i < n && src[i] != '\n' {
				i++
			}
		case c == '/' && i+1 < n && src[i+1] == '*':
			end := strings.Index(src[i+2:], "*/")
			if end < 0 {
				i = n
			} else {
				i += end + 4
			}
		case c == '\'' || c == '"':
			var b strings.Builder
			j := i + 1
			for j < n && src[j] != c && src[j] != '\n' {
				if src[j] == '\\' && j+1 < n {
					b.WriteByte(src[j+1])
					j += 2
					continue
				}
				b.WriteByte(src[j])
				j++
			}
			if j < n && src[j] == c {
				toks = append(toks, jsToken{'s', b.String()})
				j++
			}
			i = j
		case c == '`':
			i = template(i + 1)
			toks = append(toks, jsToken{'t', ""})
		case c == '/' && regexOK():
			j, class := i+1, false
			for j < n && src[j] != '\n' {
				if src[j] == '\\' {
					j += 2
					continue
				}
				if src[j] == '[' {
					class = true
				} else if src[j] == ']' {
					class = false
				} else if src[j] == '/' && !class {
					break
				}
				j++
			}
			if j < n && src[j] == '/' {
				j++
				for j < n && isIdent(src[j]) {
					j++
				}
			}
			toks = append(toks, jsToken{'t', ""})
			i = j
		case isIdent(c):
			j := i
			for j < n && isIdent(src[j]) {
				j++
			}
			toks = append(toks, jsToken{'i', src[i:j]})
			i = j
		case c == '{':
			braces = append(braces, false)
			toks = append(toks, jsToken{'p', "{"})
			i++
		case c == '}':
			if k := len(braces); k > 0 {
				tmpl := braces[k-1]
				braces = braces[:k-1]
				if tmpl {
					i = template(i + 1)
					continue
				}
			}
			toks = append(toks, jsToken{'p', "}"})
			i++
		default:
			toks = append(toks, jsToken{'p', string(c)})
			i++
		}
	}
	return toks
}

func isIdent(c byte) bool {
	return c == '_' || c == '$' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c >= 0x80
}
