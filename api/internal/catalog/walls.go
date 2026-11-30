package catalog

import (
	"encoding/json"
	"log/slog"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Walls and policies (2026-11-26, the legislation line: the machine walls and
// the standards written into code were found by agents sent to look, right
// once and drifting after; the system counts them instead; LAW-1 five and
// nine, LAW-8 two; convention: shared notes domains/1-plan/round6/
// wall-tag-convention.md). Each wall declares itself beside its code:
//
//	wall: <id> law: <LAW-k item> guards: <what> revoke: <when>
//	wall: <id> dup-of: <main id>          (one more place guarding the same)
//	policy: <id> law: <LAW-k item> ...    (a hard-coded standard that judges)
//
// The scan reads the directories the index names for class wall (and the
// same for policy) and finds the enforcement points by structure: a deny
// kind of preflight.js, a rule of an auto-mode file's hard_deny, soft_deny or
// ask, a Test of codeguard, a C, D or X action of the action catalog, a
// refusal of the release policy, a check step of a Tekton task. A point with
// a declaration in the few lines above it (or, for an auto-mode rule, inside
// its text) is anchored when its law is in force, stale when not; without
// one it is an orphan; a dup-of naming no main declaration is broken.
// Policies have no structure to find: the declarations are what is counted.
// Measures only; it refuses nothing.

const keptWallsPrefix = "walls-"

// WallsRule is the version of how points and declarations are read: a kept
// reading of another rule is read again even when the commit is the same
// (11-26: the first rule's false declarations stayed on an unchanged infra).
// Readings of different rules do not compare as they stand; WallsRules says
// what each one changed (LAW-1 five, ruling #804, 2026-11-30: the one
// measure of the walls carries its version).
const WallsRule = 9

// WallsRules are the rules so far: what each counts that the one before did
// not, so readings across a change can be put side by side.
var WallsRules = []string{
	"1 (22b321a3, 11-26): points by structure; a declaration is any wall: or policy: text",
	"2 (6c4b4d90, 11-26): a declaration opens a comment line and its id has a dot (rule 1 read prose and old references as declarations: STG 38 false policies)",
	"3 (096a487e, 11-30): text inside a backquoted string is not a point; positive controls and not-a-wall points are excluded and listed apart (rule 2 counted codeguard 36, rule 3 counts 22 on the same tree)",
	"4 (0b6a8ad6, 11-30, ruling #804 five 2): an action's tier by scope is a wall each: every C, D or X namespace of config/actuation-policy.yaml and every C, D or X return of an actions classify function; each wall carries its owner (the file's domain, or the declaration's owner:) and the reading lists every wall",
	"5 (11-30, the legislation line on #804 five 2): the unit is one tier of one action: the namespaces of a policy section at the same tier are one wall (\"<section> (<tier>: <namespaces>)\"), the returns of a classify function at the same tier are one wall (\"<function> (<tier>)\"); rule 4 counted 47 action walls on main, rule 5 counts 27. The laws in force are PROD's register alone (LAW-1 one): elsewhere the reading does not judge a law",
	"6 (11-30, ruling #806, LAW-17 three): each wall's guards, revoke and reviewed are read; complete is law, guards, revoke and owner all there; overdue is reviewed over 92 days ago, or no reviewed on a wall first seen 30 days ago or more (first seen is kept from this rule on)",
	"7 (11-30, the legislation line on LAW-1 five 1: every check that refuses an action, a merge or a release): new kinds read from git: ratchet (a row of RATCHETS.md's table), baseline (a code-health baselines.env value), git-hook (scripts/git-hooks/ and .husky/ hooks of every repository), claude-hook (agent-config/claude/hooks/), workflow (.gitea/ and .github/ workflows of every repository), admission (a ValidatingAdmissionPolicy, webhook configuration or Kyverno policy in the manifests under k8s/); a source \"*:<dir>\" is that directory of every repository; walls.coverage names what is read and what is not",
	"8 (11-30, the legislation line's RULE on #804 two): a RATCHETS.md row is a registration, not a wall: every row is excluded (registry); a row whose declaration's dup-of names an existing wall is linked, one without (no declaration, or dup-of naming nothing) is listed in registered_unlinked, a debt of the row's owner",
	"9 (11-30, ruling #809: the law review covers the multi-agent architecture's repositories for now): a repository the map claims for payload is out of scope, listed in coverage.out_of_scope and not counted (nor a registration pointing into one); each registration carries the domain of the path its row names (unknown when none)",
}

// WallLookback is how many lines above a point a declaration may stand.
const WallLookback = 8

var (
	// A declaration opens a comment line (or, in an auto-mode rule, stands in
	// its text) and its id has a dot ("preflight.shared-worktree-add"): STG
	// 11-26 02:16Z counted 38 "policies" and dozens of walls out of prose
	// ("policy: delivery") and old references ("wall: 106").
	declRe       = regexp.MustCompile(`(?:^\s*(?://+|#+|/\*+|\*+|--)\s*|^\s*|\s)(wall|policy):\s*([A-Za-z0-9_-]+\.[A-Za-z0-9_.:/-]*[A-Za-z0-9_-])`)
	commentRe    = regexp.MustCompile(`^\s*(?://|#|/\*|\*|--)`)
	declLawRe    = regexp.MustCompile(`\blaw:\s*((?:LAW|CORE)-\d+)`)
	declDupRe    = regexp.MustCompile(`\bdup-of:\s*([A-Za-z0-9_.:/-]+)`)
	declOwnerRe  = regexp.MustCompile(`\bowner:\s*([a-z][a-z0-9-]*)`)
	declFieldRe  = regexp.MustCompile(`\b(law|guards|revoke|reviewed|owner|dup-of):\s*`)
	dateRe       = regexp.MustCompile(`^\d{4}-\d{2}-\d{2}$`)
	funcNameRe   = regexp.MustCompile(`^func (?:\([^)]*\)\s*)?(\w+)\(`)
	returnTierRe = regexp.MustCompile(`^\s*return Tier([CDX])\b`)
	nsTierRe     = regexp.MustCompile(`^(\s+)([a-z0-9-]+):\s*([CDX])\s*(?:#.*)?$`)
	preflightRe  = regexp.MustCompile(`deny:\s*true,\s*kind:\s*'([^']+)'`)
	testFuncRe   = regexp.MustCompile(`^func (Test\w+)\(`)
	actionTierRe = regexp.MustCompile(`ID:\s*"?([A-Za-z0-9_]+)"?,\s*Tier:\s*Tier([CDX])\b`)
	refusedRe    = regexp.MustCompile(`\brefused\(`)
	stepNameRe   = regexp.MustCompile(`^(\s*)- name:\s*["']?([A-Za-z0-9_.-]+)`)
	checkWordRe  = regexp.MustCompile(`check|guard|gate|freeze|verify`)
)

// WallDecl is one declaration as written.
type WallDecl struct {
	Kind  string `json:"kind"` // wall or policy
	ID    string `json:"id"`
	Law   string `json:"law,omitempty"`
	DupOf string `json:"dup_of,omitempty"`
	Owner string `json:"owner,omitempty"` // owner: <domain id>, when not the file's domain
	// Guards (the harm it prevents), Revoke (when it goes) and Reviewed
	// (the last value review, YYYY-MM-DD) as written (ruling #806).
	Guards   string `json:"guards,omitempty"`
	Revoke   string `json:"revoke,omitempty"`
	Reviewed string `json:"reviewed,omitempty"`
	File     string `json:"file"`
	Line     int    `json:"line"`
}

// WallPoint is one enforcement point found by structure.
type WallPoint struct {
	Kind   string `json:"kind"` // preflight, auto-mode, codeguard, action, releasepolicy, tekton
	Name   string `json:"name"`
	File   string `json:"file"`
	Line   int    `json:"line"`
	Decl   string `json:"decl,omitempty"` // the id of the declaration beside it
	Domain string `json:"domain,omitempty"`
	// Excluded says why a point found by structure is not a wall: "control"
	// (a positive control: "control-of: <wall id>" above it, or, for a
	// codeguard test, a comment calling it the positive control) or
	// "not-a-wall" ("not-a-wall: <reason>" above it). Excluded points are
	// listed apart and not counted (Foundation 2026-11-30: 17 positive
	// controls and a report-only check were counted as orphan walls).
	Excluded string `json:"excluded,omitempty"`
	// DupOf is a registration's link to the wall that implements it.
	DupOf string `json:"dup_of,omitempty"`
	// Target is the "<repo>:<path>" a registration's row names (rule 9).
	Target string `json:"target,omitempty"`
}

var tickRe = regexp.MustCompile("(\\S*)\\s*`([^`]+)`")

// rowTarget is the repository and path a RATCHETS.md row's place cell names:
// "<repo word> `path`", "`<repo>/path`", or a bare "`path`" in the row's own
// repository. repos are the organization's names.
func rowTarget(cell, own string, repos []string) (string, string) {
	m := tickRe.FindStringSubmatch(cell)
	if m == nil {
		return "", ""
	}
	word, p := strings.ToLower(strings.TrimSpace(m[1])), strings.TrimSpace(m[2])
	for _, cut := range []string{"::", " ", "(", ":"} {
		if i := strings.Index(p, cut); i > 0 {
			p = p[:i]
		}
	}
	for _, r := range repos {
		if strings.HasPrefix(p, r+"/") {
			return r, strings.TrimPrefix(p, r+"/")
		}
	}
	if word != "" {
		for _, r := range repos {
			if r == word || strings.HasSuffix(r, "-"+word) {
				return r, p
			}
		}
	}
	return own, p
}

type keptWalls struct {
	Rule   int         `json:"rule"`
	Repo   string      `json:"repo"`
	Commit string      `json:"commit"`
	At     time.Time   `json:"at"`
	Points []WallPoint `json:"points"`
	Decls  []WallDecl  `json:"decls"`
	// DeclDomains is each declaration's file's domain, by "file:line".
	DeclDomains map[string]string `json:"decl_domains"`
}

// classSources are a class's sources in the kept index, "<repo>:<path>".
func (s *Scanner) classSources(class string) []string {
	raw, err := s.kept().Read(keptIndex)
	if err != nil || raw == nil {
		return nil
	}
	var ix Index
	if json.Unmarshal(raw, &ix) != nil {
		return nil
	}
	for _, c := range ix.Classes {
		if c.Class == class {
			return c.Sources
		}
	}
	return nil
}

// wallRoots are the directories of repo the index names for walls and
// policies; a source "*:<dir>" names that directory of every repository.
func (s *Scanner) wallRoots(repo string) []string {
	seen := map[string]bool{}
	var roots []string
	for _, class := range []string{"wall", "policy"} {
		for _, src := range s.classSources(class) {
			r, dir, ok := strings.Cut(src, ":")
			if ok && (r == repo || r == "*") && !seen[dir] {
				seen[dir] = true
				roots = append(roots, strings.TrimSuffix(dir, "/"))
			}
		}
	}
	return roots
}

func wallFile(f string) bool {
	if strings.Contains(f, "node_modules/") || strings.Contains(f, "/testdata/") || strings.Contains(f, ".generated.") ||
		strings.Contains(f, "/fixtures/") || strings.Contains(f, "__tests__/") {
		return false
	}
	switch path.Ext(f) {
	case ".go", ".js", ".mjs", ".ts", ".tsx", ".py", ".sh", ".yaml", ".yml", ".json", ".env", ".md":
		return true
	case "":
		return isHook(f)
	}
	return false
}

// isHook is a git hook file: under scripts/git-hooks/ or .husky/, with no
// extension and not a helper ("_" or install).
func isHook(f string) bool {
	dir, base := path.Dir(f), path.Base(f)
	if path.Ext(base) != "" || strings.HasPrefix(base, "_") || strings.HasPrefix(base, ".") {
		return false
	}
	return strings.HasSuffix(dir, "scripts/git-hooks") || dir == ".husky" || strings.HasSuffix(dir, "/.husky")
}

var (
	baselineRe  = regexp.MustCompile(`^([A-Z][A-Z0-9_]*)=`)
	admissionRe = regexp.MustCompile(`^kind:\s*(ValidatingAdmissionPolicy|ValidatingWebhookConfiguration|MutatingWebhookConfiguration|ClusterPolicy)\s*$`)
	metaNameRe  = regexp.MustCompile(`^  name:\s*(\S+)`)
)

// fileHeadDecl is a file-level point's declaration: the first wall: in the
// file's first lines (a hook, a workflow).
func fileHeadDecl(file string, lines []string) string {
	for i := 0; i < len(lines) && i < 15; i++ {
		if d := declsIn(file, []string{lines[i]}); len(d) > 0 && d[0].Kind == "wall" {
			return d[0].ID
		}
	}
	return ""
}

// declsIn reads the declarations of one file's comment lines (rule says
// the lines are rule texts, read whole).
func declsIn(file string, lines []string) []WallDecl { return readDecls(file, lines, false) }

func readDecls(file string, lines []string, rule bool) []WallDecl {
	var out []WallDecl
	for i, l := range lines {
		if !rule && !commentRe.MatchString(l) {
			continue
		}
		for _, m := range declRe.FindAllStringSubmatchIndex(l, -1) {
			d := WallDecl{Kind: l[m[2]:m[3]], ID: strings.TrimRight(l[m[4]:m[5]], ".,;"), File: file, Line: i + 1}
			rest := l[m[1]:]
			if next := declRe.FindStringIndex(rest); next != nil {
				rest = rest[:next[0]]
			}
			if lm := declLawRe.FindStringSubmatch(rest); lm != nil {
				d.Law = lm[1]
			}
			if dm := declDupRe.FindStringSubmatch(rest); dm != nil {
				d.DupOf = strings.TrimRight(dm[1], ".,;")
			}
			if om := declOwnerRe.FindStringSubmatch(rest); om != nil {
				d.Owner = om[1]
			}
			fields := declFieldRe.FindAllStringSubmatchIndex(rest, -1)
			for n, f := range fields {
				end := len(rest)
				if n+1 < len(fields) {
					end = fields[n+1][0]
				}
				v := strings.TrimSpace(strings.TrimRight(strings.TrimSpace(rest[f[1]:end]), "*/"))
				switch rest[f[2]:f[3]] {
				case "guards":
					d.Guards = v
				case "revoke":
					d.Revoke = v
				case "reviewed":
					if dateRe.MatchString(v) {
						d.Reviewed = v
					}
				}
			}
			out = append(out, d)
		}
	}
	return out
}

// pointsIn finds one file's enforcement points by structure.
func pointsIn(file string, raw []byte, lines []string) []WallPoint {
	var out []WallPoint
	base := path.Base(file)
	switch {
	case base == "preflight.js":
		seen := map[string]bool{}
		for i, l := range lines {
			if m := preflightRe.FindStringSubmatch(l); m != nil && !seen[m[1]] {
				seen[m[1]] = true
				out = append(out, WallPoint{Kind: "preflight", Name: m[1], File: file, Line: i + 1})
			}
		}
	case strings.HasSuffix(base, ".autoMode.json"):
		var doc map[string]any
		if json.Unmarshal(raw, &doc) != nil {
			return nil
		}
		for _, list := range []string{"hard_deny", "soft_deny", "ask"} {
			rules, _ := doc[list].([]any)
			for i, r := range rules {
				text, _ := r.(string)
				if text == "" || strings.HasPrefix(text, "$") {
					continue
				}
				p := WallPoint{Kind: "auto-mode", Name: list + "[" + itoa(i) + "]", File: file}
				if d := readDecls(file, []string{text}, true); len(d) > 0 && d[0].Kind == "wall" {
					p.Decl = d[0].ID
				}
				out = append(out, p)
			}
		}
	case strings.Contains(file, "/codeguard/") && strings.HasSuffix(base, "_test.go"):
		raw := inRawString(lines)
		for i, l := range lines {
			if raw[i] {
				continue // a "func Test" inside a backquoted string is text, not a test
			}
			if m := testFuncRe.FindStringSubmatch(l); m != nil {
				out = append(out, WallPoint{Kind: "codeguard", Name: m[1], File: file, Line: i + 1})
			}
		}
	case strings.HasSuffix(file, "internal/actions/catalog.go"):
		for i, l := range lines {
			if m := actionTierRe.FindStringSubmatch(l); m != nil {
				out = append(out, WallPoint{Kind: "action", Name: m[1] + " (" + m[2] + ")", File: file, Line: i + 1})
			}
		}
		out = append(out, classifyReturns(file, lines)...)
	case strings.Contains(file, "internal/actions/") && path.Ext(file) == ".go" && !strings.HasSuffix(base, "_test.go"):
		out = append(out, classifyReturns(file, lines)...)
	case base == "RATCHETS.md":
		table := false
		for i, l := range lines {
			t := strings.TrimSpace(l)
			if strings.HasPrefix(t, "## ") {
				table = strings.Contains(t, "现有防线")
				continue
			}
			if !table || !strings.HasPrefix(t, "|") || strings.HasPrefix(t, "| 防线") || strings.HasPrefix(t, "|---") || strings.HasPrefix(t, "| ---") {
				continue
			}
			cells := strings.Split(strings.TrimPrefix(t, "|"), "|")
			cell := strings.TrimSpace(cells[0])
			place := ""
			if len(cells) > 1 {
				place = cells[1]
			}
			if r := []rune(cell); len(r) > 60 {
				cell = string(r[:60]) + "…"
			}
			p := WallPoint{Kind: "ratchet", Name: cell, File: file, Line: i + 1, Excluded: "registry", Target: place}
			if d := readDecls(file, []string{t}, true); len(d) > 0 && d[0].Kind == "wall" {
				p.Decl, p.DupOf = d[0].ID, d[0].DupOf
			}
			out = append(out, p)
		}
	case base == "baselines.env":
		for i, l := range lines {
			if m := baselineRe.FindStringSubmatch(l); m != nil {
				out = append(out, WallPoint{Kind: "baseline", Name: m[1], File: file, Line: i + 1})
			}
		}
	case isHook(file):
		out = append(out, WallPoint{Kind: "git-hook", Name: file, File: file, Line: 1, Decl: fileHeadDecl(file, lines)})
	case strings.Contains(file, "claude/hooks/") && (path.Ext(file) == ".js" || path.Ext(file) == ".py") &&
		!strings.Contains(base, "test") && !strings.HasSuffix(base, ".test.js"):
		out = append(out, WallPoint{Kind: "claude-hook", Name: base, File: file, Line: 1, Decl: fileHeadDecl(file, lines)})
	case (strings.Contains(file, ".gitea/workflows/") || strings.Contains(file, ".github/workflows/")) && (path.Ext(file) == ".yml" || path.Ext(file) == ".yaml"):
		out = append(out, WallPoint{Kind: "workflow", Name: file, File: file, Line: 1, Decl: fileHeadDecl(file, lines)})
	case (strings.HasPrefix(file, "k8s/") || strings.Contains(file, "/k8s/")) && (path.Ext(file) == ".yaml" || path.Ext(file) == ".yml"):
		for i, l := range lines {
			m := admissionRe.FindStringSubmatch(l)
			if m == nil {
				continue
			}
			name := m[1]
			for j := i + 1; j < len(lines) && j < i+12; j++ {
				if strings.HasPrefix(lines[j], "---") {
					break
				}
				if nm := metaNameRe.FindStringSubmatch(lines[j]); nm != nil {
					name = m[1] + "/" + nm[1]
					break
				}
			}
			out = append(out, WallPoint{Kind: "admission", Name: name, File: file, Line: i + 1})
		}
		if strings.Contains(file, "k8s/cicd/") {
			out = append(out, tektonSteps(file, lines)...)
		}
	case file == "config/actuation-policy.yaml": // the one source; copies elsewhere (a Tekton task's) are mirrors
		section, ns := "", -1
		for i, l := range lines {
			if t := strings.TrimSpace(l); t != "" && !strings.HasPrefix(l, " ") && !strings.HasPrefix(t, "#") {
				section, ns = strings.TrimSuffix(strings.Fields(t)[0], ":"), -1
				continue
			}
			indent := len(l) - len(strings.TrimLeft(l, " "))
			if strings.TrimSpace(l) == "namespaces:" {
				ns = indent
				continue
			}
			if ns >= 0 && strings.TrimSpace(l) != "" && !strings.HasPrefix(strings.TrimSpace(l), "#") && indent <= ns {
				ns = -1
			}
			if m := nsTierRe.FindStringSubmatch(l); ns >= 0 && m != nil && len(m[1]) > ns {
				out = append(out, WallPoint{Kind: "action", Name: section + " (" + m[3] + ", " + m[2] + ")", File: file, Line: i + 1})
			}
		}
	case strings.Contains(file, "internal/releasepolicy/") && path.Ext(file) == ".go" && !strings.HasSuffix(base, "_test.go"):
		for i, l := range lines {
			t := strings.TrimSpace(l)
			if refusedRe.MatchString(l) && !strings.HasPrefix(t, "//") && !strings.HasPrefix(t, "func refused") {
				out = append(out, WallPoint{Kind: "releasepolicy", Name: base + ":" + itoa(i+1), File: file, Line: i + 1})
			}
		}
	}
	out = mergeTiers(out)
	// A declaration in the few lines above a point (or on its line) is its,
	// up to the point above it: one declaration belongs to one point.
	at := map[int]bool{}
	for _, p := range out {
		at[p.Line] = true
	}
	for i := range out {
		if out[i].Line == 0 || out[i].Decl != "" {
			continue
		}
		for j := out[i].Line - 1; j >= 0 && j >= out[i].Line-1-WallLookback; j-- {
			if j < out[i].Line-1 && at[j+1] {
				break
			}
			if d := declsIn(file, []string{lines[j]}); len(d) > 0 && d[0].Kind == "wall" {
				out[i].Decl = d[0].ID
				break
			}
		}
	}
	// Not walls: a positive control, or a point said not to be one.
	for i := range out {
		if out[i].Line == 0 {
			continue
		}
		for j := out[i].Line - 2; j >= 0 && j >= out[i].Line-1-WallLookback; j-- {
			if at[j+1] || !commentRe.MatchString(lines[j]) && strings.TrimSpace(lines[j]) != "" {
				break
			}
			l := strings.ToLower(lines[j])
			switch {
			case strings.Contains(l, "not-a-wall:"):
				out[i].Excluded = "not-a-wall"
			case strings.Contains(l, "control-of:"), out[i].Kind == "codeguard" && strings.Contains(l, "positive control"):
				out[i].Excluded = "control"
			}
			if out[i].Excluded != "" {
				out[i].Decl = ""
				break
			}
		}
	}
	return out
}

// tektonSteps are a Tekton file's check steps (a step whose name says check,
// guard, gate, freeze or verify).
func tektonSteps(file string, lines []string) []WallPoint {
	var out []WallPoint
	steps := -1
	for i, l := range lines {
		indent := len(l) - len(strings.TrimLeft(l, " "))
		t := strings.TrimSpace(l)
		if t == "steps:" {
			steps = indent
			continue
		}
		if steps >= 0 && t != "" && indent <= steps && !strings.HasPrefix(t, "-") {
			steps = -1
		}
		if steps < 0 {
			continue
		}
		if m := stepNameRe.FindStringSubmatch(l); m != nil && len(m[1]) <= steps+2 && checkWordRe.MatchString(m[2]) {
			out = append(out, WallPoint{Kind: "tekton", Name: m[2], File: file, Line: i + 1})
		}
	}
	return out
}

// mergeTiers makes one wall of one tier of one action (rule 5): the policy
// namespaces of a section at a tier, the returns of a classify function at a
// tier. The merged point stands at the first line, where its declaration
// goes.
func mergeTiers(pts []WallPoint) []WallPoint {
	var out []WallPoint
	at := map[string]int{}
	for _, p := range pts {
		key, scope := "", ""
		if p.Kind == "action" {
			if i := strings.Index(p.Name, " ("); i > 0 && strings.Contains(p.Name, ", ") {
				// "<section> (<tier>, <namespace>)"
				inner := strings.TrimSuffix(p.Name[i+2:], ")")
				tier, ns, _ := strings.Cut(inner, ", ")
				key, scope = p.Name[:i]+" ("+tier, ns
			} else if j := strings.Index(p.Name, "):"); j > 0 && strings.HasPrefix(p.Name, "classify") {
				key = p.Name[:j] // "<function> (<tier>"
			}
		}
		if key == "" {
			out = append(out, p)
			continue
		}
		if i, ok := at[key]; ok {
			if scope != "" {
				out[i].Name = strings.TrimSuffix(out[i].Name, ")") + ", " + scope + ")"
			}
			continue
		}
		p.Name = key + ")"
		if scope != "" {
			p.Name = key + ": " + scope + ")"
		}
		at[key] = len(out)
		out = append(out, p)
	}
	return out
}

// classifyReturns are the C, D and X tiers an actions classify function
// returns: each is a wall of its own (ruling #804 five 2), named
// "<function> (<tier>):<line>" until a declaration names it.
func classifyReturns(file string, lines []string) []WallPoint {
	var out []WallPoint
	fn := ""
	for i, l := range lines {
		if m := funcNameRe.FindStringSubmatch(l); m != nil {
			fn = m[1]
			continue
		}
		if !strings.HasPrefix(fn, "classify") {
			continue
		}
		if m := returnTierRe.FindStringSubmatch(l); m != nil {
			out = append(out, WallPoint{Kind: "action", Name: fn + " (" + m[1] + "):" + itoa(i+1), File: file, Line: i + 1})
		}
	}
	return out
}

// inRawString says, for each line, whether it starts inside a Go raw
// (backquoted) string literal; backquotes in line comments and in
// double-quoted strings are skipped.
func inRawString(lines []string) []bool {
	out := make([]bool, len(lines))
	in := false
	for i, l := range lines {
		out[i] = in
		quoted := false
		for k := 0; k < len(l); k++ {
			c := l[k]
			switch {
			case in:
				if c == '`' {
					in = false
				}
			case quoted:
				if c == '\\' {
					k++
				} else if c == '"' {
					quoted = false
				}
			case c == '"':
				quoted = true
			case c == '`':
				in = true
			case c == '/' && k+1 < len(l) && l[k+1] == '/':
				k = len(l)
			}
		}
	}
	return out
}

func itoa(n int) string { return strconv.Itoa(n) }

// keepWalls reads the wall roots of repo's tree when its commit changed.
func (s *Scanner) keepWalls(repo string, t Tree, now time.Time) {
	roots := s.wallRoots(repo)
	if len(roots) == 0 {
		return
	}
	if raw, err := s.kept().Read(keptWallsPrefix + repo); err == nil && raw != nil {
		var k keptWalls
		if json.Unmarshal(raw, &k) == nil && k.Commit == t.Commit && k.Rule == WallsRule {
			return
		}
	}
	owners, _ := s.lastOwners(repo)
	pool, _ := s.Last(repo)
	domainOf := func(f string) string {
		o := OwnerOf(owners, pool, f)
		if len(o.Domains) > 0 {
			return o.Domains[0]
		}
		return ""
	}
	k := keptWalls{Rule: WallsRule, Repo: repo, Commit: t.Commit, At: now.UTC(), Points: []WallPoint{}, Decls: []WallDecl{}, DeclDomains: map[string]string{}}
	for _, f := range t.Files {
		under := false
		for _, r := range roots {
			if r == "" || f == r || strings.HasPrefix(f, r+"/") {
				under = true
				break
			}
		}
		if !under || !wallFile(f) {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil || !ok || len(raw) > RepoRefMaxBytes {
			continue
		}
		text := string(raw)
		lines := strings.Split(text, "\n")
		var decls []WallDecl
		if strings.Contains(text, "wall:") || strings.Contains(text, "policy:") {
			decls = declsIn(f, lines)
		}
		points := pointsIn(f, raw, lines)
		if len(decls) == 0 && len(points) == 0 {
			continue
		}
		d := domainOf(f)
		for _, x := range decls {
			k.Decls = append(k.Decls, x)
			if d != "" {
				k.DeclDomains[x.File+":"+itoa(x.Line)] = d
			}
		}
		for _, p := range points {
			p.Domain = d
			if p.Kind == "ratchet" {
				r, at := rowTarget(p.Target, repo, s.repoNames())
				p.Target, p.Domain = "", "unknown"
				if at != "" {
					p.Target = r + ":" + at
					if dom := s.domainAt(r, at); dom != "" {
						p.Domain = dom
					}
				}
			}
			k.Points = append(k.Points, p)
		}
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptWallsPrefix+repo, out); err != nil {
			slog.Warn("catalog: keep walls", "repo", repo, "err", err)
		}
	}
}

// WallCounts are one kind's (walls or policies) numbers.
type WallCounts struct {
	Total    int `json:"total"`
	Anchored int `json:"anchored"`
	Orphan   int `json:"orphan"`
	Stale    int `json:"stale"`
	Dup      int `json:"dup"`
	Broken   int `json:"broken"`
}

// WallRow is one wall of the reading.
type WallRow struct {
	Kind  string `json:"kind"`
	Name  string `json:"name"`
	ID    string `json:"id,omitempty"` // the declaration's id
	Law   string `json:"law,omitempty"`
	State string `json:"state"` // anchored, orphan, stale, dup, broken
	Owner string `json:"owner,omitempty"`
	Where string `json:"where"` // "<repo>:<file>:<line>"
	// Guards, Revoke and Reviewed as the declaration writes them; Complete
	// when law, guards, revoke and owner are all there; FirstSeen the day
	// the scan first saw this wall (kept from rule 6 on); Overdue when the
	// last review is over ReviewDays old, or a wall first seen NewWallDays
	// ago or more has none (ruling #806, LAW-17 three).
	Guards    string `json:"guards,omitempty"`
	Revoke    string `json:"revoke,omitempty"`
	Reviewed  string `json:"reviewed,omitempty"`
	Complete  bool   `json:"complete"`
	FirstSeen string `json:"first_seen,omitempty"`
	Overdue   bool   `json:"overdue"`
}

// domainAt is the domain of a path of a repository by the map: its table's
// row, or the map's claim of the whole repository; "" when neither says.
func (s *Scanner) domainAt(repo, p string) string {
	owners, _ := s.lastOwners(repo)
	pool, _ := s.Last(repo)
	if o := OwnerOf(owners, pool, p); len(o.Domains) > 0 {
		return o.Domains[0]
	}
	return s.repoClaim(repo)
}

// repoClaim is the domain the map's review claims a whole repository for.
func (s *Scanner) repoClaim(repo string) string {
	claims := map[string]map[string]Review{}
	if raw, err := s.kept().Read(keptOthers); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &claims)
	}
	if c, ok := claims[repo]["."]; ok && c.Verdict == VerdictClaim {
		return c.Domain
	}
	return ""
}

// OutOfScopeDomain is the domain whose repositories the law review leaves
// out for now (ruling #809, 2026-11-30: the multi-agent architecture's
// repositories first; the business payload later).
const OutOfScopeDomain = "payload"

// WallsCoverage is what the walls reading covers (the legislation line,
// 2026-11-30: the reading does not close until it says what it misses).
type WallsCoverage struct {
	// ReposRead is how many of the organization's repositories had a walls
	// reading kept, of ReposListed.
	ReposRead   int `json:"repos_read"`
	ReposListed int `json:"repos_listed"`
	// OutOfScope are the repositories the map claims for OutOfScopeDomain:
	// not in ReposListed, not read into the counts (ruling #809).
	OutOfScope []string       `json:"out_of_scope"`
	Kinds      []CoverageKind `json:"kinds"`
}

// CoverageKind is one kind of wall: read or not, from where, and what is
// missing when not.
type CoverageKind struct {
	Kind   string `json:"kind"`
	Read   bool   `json:"read"`
	Source string `json:"source"`
	Note   string `json:"note,omitempty"`
}

// WallKinds are the kinds of wall LAW-1 five 1 names (every check that
// refuses an action, a merge or a release), read or not.
var WallKinds = []CoverageKind{
	{Kind: "preflight", Read: true, Source: "preflight.js deny kinds"},
	{Kind: "auto-mode", Read: true, Source: "*.autoMode.json hard_deny, soft_deny, ask"},
	{Kind: "codeguard", Read: true, Source: "codeguard tests"},
	{Kind: "action", Read: true, Source: "the action catalog, config/actuation-policy.yaml, actions classify functions"},
	{Kind: "releasepolicy", Read: true, Source: "release policy refusals"},
	{Kind: "tekton", Read: true, Source: "Tekton check steps under k8s/cicd/"},
	{Kind: "ratchet", Read: true, Source: "RATCHETS.md table rows",
		Note: "registrations, not walls (rule 8): excluded, linked by dup-of to the wall that implements them; the unlinked are registered_unlinked"},
	{Kind: "baseline", Read: true, Source: "code-health baselines.env values"},
	{Kind: "git-hook", Read: true, Source: "scripts/git-hooks/ and .husky/ of every repository"},
	{Kind: "claude-hook", Read: true, Source: "agent-config/claude/hooks/"},
	{Kind: "workflow", Read: true, Source: ".gitea/workflows/ and .github/workflows/ of every repository"},
	{Kind: "admission", Read: true, Source: "ValidatingAdmissionPolicy, webhook configurations, Kyverno policies in the manifests under k8s/",
		Note: "read from git, not from the cluster: the platform's cluster identity may not list admission policies (granting it is RBAC, the Owner's), so what is installed but not in git is not compared here"},
	{Kind: "branch-protection", Read: false, Source: "Gitea branch protection and merge rules",
		Note: "not read: they live in Gitea's settings, not in git. The way is a read-only host recipe (LAW-6 seven 1) that reads them on a schedule into git or the platform for the scan; it needs a recipe registered by the compute line and a Gitea credential with the repositories' settings (admin) read on the execution port, which is the Owner's"},
	{Kind: "other-repo-ci", Read: false, Source: "the other repositories' own CI checks",
		Note: "their CI runs as Tekton pipelines in bifrost-trade-infra (read as tekton); a check that lives only in a repository's own scripts and is called by those pipelines is the pipeline step, not seen by itself"},
}

// ReviewDays is how old a wall's last value review may be; NewWallDays how
// long a new wall may go unreviewed (ruling #806).
const (
	ReviewDays  = 92
	NewWallDays = 30
)

const keptWallsSeen = "walls-first-seen"

// WallsReading is status.walls / status.policies.
type WallsReading struct {
	Measured bool `json:"measured"`
	// Rule is the version of the measure (WallsRule); Rules what each
	// version changed.
	Rule  int      `json:"rule"`
	Rules []string `json:"rules"`
	// LawsRead is false when the laws in force could not be read: no
	// declaration is then judged stale or anchored by its law, only by
	// being there. The laws are PROD's register alone (LAW-1 one), so only
	// PROD reads them; LawsNote says why they were not read.
	LawsRead bool                 `json:"laws_read"`
	LawsNote string               `json:"laws_note,omitempty"`
	Repos    map[string]time.Time `json:"repos"`
	WallCounts
	ByKind   map[string]WallCounts `json:"by_kind,omitempty"`
	ByDomain map[string]WallCounts `json:"by_domain"`
	// Excluded counts the points found by structure that are not walls
	// (positive controls, "not-a-wall"), listed in ExcludedList.
	Excluded     int      `json:"excluded"`
	ExcludedList []string `json:"excluded_list"`
	// Registered counts the registrations (RATCHETS.md rows); those whose
	// dup-of names no wall are RegisteredUnlinked, each a debt: add the
	// mechanism, or remove the row (rule 8).
	Registered         int      `json:"registered"`
	RegisteredUnlinked []string `json:"registered_unlinked"`
	// UnlinkedByDomain counts the unlinked registrations by the domain of
	// the path each row names ("unknown" when the row names none).
	UnlinkedByDomain map[string]int `json:"unlinked_by_domain"`
	// Complete counts the walls (not dup) with law, guards, revoke and owner
	// all there, of Primary; Overdue the walls whose review is overdue,
	// named in OverdueList (ruling #806).
	Primary     int      `json:"primary"`
	Complete    int      `json:"complete"`
	Overdue     int      `json:"overdue"`
	OverdueList []string `json:"overdue_list"`
	// Coverage is what this reading looks at and what it does not.
	Coverage *WallsCoverage `json:"coverage,omitempty"`
	// List is every wall with its state and owner (ruling #804: each wall
	// carries its owner; the file's domain unless the declaration says
	// owner:).
	List []WallRow `json:"list"`
	// Orphans, Stale and Broken name what to fix, "<kind> <name> (<file>:<line>)".
	Orphans    []string `json:"orphans"`
	StaleList  []string `json:"stale_list"`
	BrokenList []string `json:"broken_list"`
}

func newWallsReading() WallsReading {
	return WallsReading{Rule: WallsRule, Rules: WallsRules, Repos: map[string]time.Time{}, ByKind: map[string]WallCounts{}, ByDomain: map[string]WallCounts{},
		Orphans: []string{}, StaleList: []string{}, BrokenList: []string{}, ExcludedList: []string{}, List: []WallRow{}, OverdueList: []string{}, RegisteredUnlinked: []string{}, UnlinkedByDomain: map[string]int{}}
}

// walls gathers the kept walls of every repository: walls (points and their
// declarations) and policies (declarations only). laws are the codes in
// force (LAW-k, CORE-k); nil when they could not be read.
func (s *Scanner) walls(laws map[string]bool) (WallsReading, WallsReading) {
	w, p := newWallsReading(), newWallsReading()
	w.LawsRead, p.LawsRead = laws != nil, laws != nil
	if laws == nil {
		w.LawsNote = "the laws in force are PROD's register alone (LAW-1 one): this reading does not judge a declaration's law; PROD's does"
		p.LawsNote = w.LawsNote
	}
	var all []keptWalls
	var outOfScope, inScope []string
	for _, r := range s.repoNames() {
		if s.repoClaim(r) == OutOfScopeDomain {
			outOfScope = append(outOfScope, r)
			continue
		}
		inScope = append(inScope, r)
		raw, err := s.kept().Read(keptWallsPrefix + r)
		var k keptWalls
		if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
			continue
		}
		all = append(all, k)
		w.Repos[r], p.Repos[r] = k.At, k.At
	}
	if len(all) == 0 {
		return w, p
	}
	w.Measured, p.Measured = true, true
	mainIDs := map[string]bool{}
	for _, k := range all {
		for _, d := range k.Decls {
			if d.Kind == "wall" && d.DupOf == "" {
				mainIDs[d.ID] = true
			}
		}
	}
	add := func(r *WallsReading, kind, domain string, f func(c *WallCounts)) {
		f(&r.WallCounts)
		if kind != "" {
			c := r.ByKind[kind]
			f(&c)
			r.ByKind[kind] = c
		}
		if domain == "" {
			domain = "unclaimed"
		}
		c := r.ByDomain[domain]
		f(&c)
		r.ByDomain[domain] = c
	}
	// judge is a declaration's state: anchored, stale, dup or broken.
	judge := func(d WallDecl) string {
		switch {
		case d.DupOf != "" && !mainIDs[d.DupOf]:
			return "broken"
		case d.DupOf != "":
			return "dup"
		case d.Law == "" || (laws != nil && !laws[d.Law]):
			return "stale"
		}
		return "anchored"
	}
	declByID := map[string]WallDecl{}
	for _, k := range all {
		for _, d := range k.Decls {
			if d.Kind == "wall" {
				if _, ok := declByID[d.ID]; !ok {
					declByID[d.ID] = d
				}
			}
		}
		for _, pt := range k.Points {
			where := pt.Kind + " " + pt.Name + " (" + k.Repo + ":" + pt.File + lineSuffix(pt.Line) + ")"
			if pt.Excluded == "registry" {
				if pt.Domain == OutOfScopeDomain {
					continue // a registration of a payload repository's defence (rule 9)
				}
				w.Excluded++
				w.Registered++
				if pt.DupOf == "" || !mainIDs[pt.DupOf] {
					w.RegisteredUnlinked = append(w.RegisteredUnlinked, "["+pt.Domain+"] "+where+" -> "+orNone(pt.Target)+" dup-of "+orNone(pt.DupOf))
					w.UnlinkedByDomain[pt.Domain]++
				}
				continue
			}
			if pt.Excluded != "" {
				w.Excluded++
				w.ExcludedList = append(w.ExcludedList, where+" "+pt.Excluded)
				continue
			}
			d, declared := declByID[pt.Decl]
			if !declared {
				d = WallDecl{ID: pt.Decl}
			}
			owner := pt.Domain
			if d.Owner != "" {
				owner = d.Owner
			}
			state := "orphan"
			if pt.Decl != "" {
				state = judge(d)
			}
			w.List = append(w.List, WallRow{Kind: pt.Kind, Name: pt.Name, ID: pt.Decl, Law: d.Law, State: state, Owner: owner,
				Where: k.Repo + ":" + pt.File + lineSuffix(pt.Line), Guards: d.Guards, Revoke: d.Revoke, Reviewed: d.Reviewed})
			add(&w, pt.Kind, owner, func(c *WallCounts) { c.Total++ })
			switch state {
			case "orphan":
				add(&w, pt.Kind, owner, func(c *WallCounts) { c.Orphan++ })
				w.Orphans = append(w.Orphans, where)
			case "anchored":
				add(&w, pt.Kind, owner, func(c *WallCounts) { c.Anchored++ })
			case "stale":
				add(&w, pt.Kind, owner, func(c *WallCounts) { c.Stale++ })
				w.StaleList = append(w.StaleList, where+" law "+orNone(d.Law))
			case "dup":
				add(&w, pt.Kind, owner, func(c *WallCounts) { c.Dup++ })
			case "broken":
				add(&w, pt.Kind, owner, func(c *WallCounts) { c.Broken++ })
				w.BrokenList = append(w.BrokenList, where+" dup-of "+d.DupOf)
			}
		}
		for _, d := range k.Decls {
			if d.Kind != "policy" {
				continue
			}
			dom := k.DeclDomains[d.File+":"+itoa(d.Line)]
			if d.Owner != "" {
				dom = d.Owner
			}
			where := "policy " + d.ID + " (" + k.Repo + ":" + d.File + lineSuffix(d.Line) + ")"
			add(&p, "", dom, func(c *WallCounts) { c.Total++ })
			switch judge(d) {
			case "anchored":
				add(&p, "", dom, func(c *WallCounts) { c.Anchored++ })
			case "stale":
				add(&p, "", dom, func(c *WallCounts) { c.Stale++ })
				p.StaleList = append(p.StaleList, where+" law "+orNone(d.Law))
			case "dup":
				add(&p, "", dom, func(c *WallCounts) { c.Dup++ })
			case "broken":
				add(&p, "", dom, func(c *WallCounts) { c.Broken++ })
				p.BrokenList = append(p.BrokenList, where+" dup-of "+d.DupOf)
			}
		}
	}
	s.reviewWalls(&w)
	sort.Strings(outOfScope)
	if outOfScope == nil {
		outOfScope = []string{}
	}
	w.Coverage = &WallsCoverage{ReposRead: len(all), ReposListed: len(inScope), OutOfScope: outOfScope, Kinds: WallKinds}
	for _, r := range []*WallsReading{&w, &p} {
		sort.Strings(r.Orphans)
		sort.Strings(r.StaleList)
		sort.Strings(r.BrokenList)
		sort.Strings(r.ExcludedList)
		sort.Strings(r.RegisteredUnlinked)
	}
	p.ByKind = nil
	return w, p
}

// reviewWalls fills each wall's completeness, first sighting and review
// state, and keeps the first sightings (ruling #806).
func (s *Scanner) reviewWalls(w *WallsReading) {
	now := s.now().UTC()
	today := now.Format("2006-01-02")
	seen := map[string]string{}
	if raw, err := s.kept().Read(keptWallsSeen); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &seen)
	}
	changed := false
	for i := range w.List {
		r := &w.List[i]
		key := r.ID
		if key == "" {
			key = r.Kind + "|" + r.Name
		}
		if seen[key] == "" {
			seen[key], changed = today, true
		}
		r.FirstSeen = seen[key]
		if r.State == "dup" {
			continue
		}
		w.Primary++
		r.Complete = r.Law != "" && r.Guards != "" && r.Revoke != "" && r.Owner != ""
		if r.Complete {
			w.Complete++
		}
		if r.Reviewed != "" {
			if t, err := time.Parse("2006-01-02", r.Reviewed); err == nil {
				r.Overdue = now.Sub(t) > ReviewDays*24*time.Hour
			}
		} else if t, err := time.Parse("2006-01-02", r.FirstSeen); err == nil {
			r.Overdue = now.Sub(t) >= NewWallDays*24*time.Hour
		}
		if r.Overdue {
			w.Overdue++
			w.OverdueList = append(w.OverdueList, r.Kind+" "+r.Name+" ("+r.Where+") reviewed "+orNone(r.Reviewed)+", first seen "+r.FirstSeen)
		}
	}
	if changed {
		if raw, err := json.Marshal(seen); err == nil {
			_ = s.kept().Write(keptWallsSeen, raw)
		}
	}
	sort.Strings(w.OverdueList)
}

func lineSuffix(n int) string {
	if n <= 0 {
		return ""
	}
	return ":" + itoa(n)
}
