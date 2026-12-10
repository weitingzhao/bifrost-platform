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

	"gopkg.in/yaml.v3"
)

// Walls and policies, counted by the scan (LAW-1 five and nine, LAW-8 two;
// convention: the legislation domain's wall-tag-convention). Each wall
// declares itself beside its code:
//
//	wall: <id> law: <LAW-k item> guards: <what> revoke: <when>
//	wall: <id> dup-of: <main id>          (one more place guarding the same)
//	wall: <id> ... blocks_as: <kind>:<label>[, ...]  (its label in a block record)
//	wall: <id> ... basis: <source>[:<ref>][, ...]      (the data it is set on)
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
// reading of another rule is read again even when the commit is the same,
// so a change of rule reaches every repository at once. Readings of
// different rules do not compare as they stand; WallsRules says what each
// one changed (LAW-1 five, #804: the measure carries its version). The
// reading counts the walls (total, anchored, excluded) and the points no
// law carries (orphan).
//
// lands: LAW-1.5 kind: measure
// lands: LAW-1.9 kind: measure
// lands: LAW-15.2 kind: measure
const WallsRule = 23

// WallsRules are the rules so far: what each counts that the one before did
// not, so readings across a change can be put side by side.
// When each rule came in is not written here: the kept days carry the rule
// each reading was taken under (DailyPoint), and git the commit.
var WallsRules = []string{
	"1: points by structure; a declaration is any wall: or policy: text",
	"2: a declaration opens a comment line and its id has a dot (rule 1 read prose and old references as declarations)",
	"3: text inside a backquoted string is not a point; positive controls and not-a-wall points are excluded and listed apart",
	"4: an action's tier by scope is a wall each: every C, D or X namespace of config/actuation-policy.yaml and every C, D or X return of an actions classify function; each wall carries its owner (the file's domain, or the declaration's owner:) and the reading lists every wall",
	"5: the unit is one tier of one action: the namespaces of a policy section at the same tier are one wall (\"<section> (<tier>: <namespaces>)\"), the returns of a classify function at the same tier are one wall (\"<function> (<tier>)\"). The laws in force are PROD's register alone (LAW-1 one): elsewhere the reading does not judge a law",
	"6: each wall's guards, revoke and reviewed are read; complete is law, guards, revoke and owner all there; overdue is reviewed over 92 days ago, or no reviewed on a wall first seen 30 days ago or more (first seen is kept from this rule on)",
	"7: new kinds read from git: ratchet (a row of RATCHETS.md's table), baseline (a code-health baselines.env value), git-hook (scripts/git-hooks/ and .husky/ hooks of every repository), claude-hook (agent-config/claude/hooks/), workflow (.gitea/ and .github/ workflows of every repository), admission (a ValidatingAdmissionPolicy, webhook configuration or Kyverno policy in the manifests under k8s/); a source \"*:<dir>\" is that directory of every repository; walls.coverage names what is read and what is not",
	"8: a RATCHETS.md row is a registration, not a wall: every row is excluded (registry); a row whose declaration's dup-of names an existing wall is linked, one without (no declaration, or dup-of naming nothing) is listed in registered_unlinked, a debt of the row's owner",
	"9: a repository the map claims for payload is out of scope, listed in coverage.out_of_scope and not counted (nor a registration pointing into one); each registration carries the domain of the path its row names (unknown when none)",
	"10: a rule of an auto-mode file, or an ask of release-permissions.json (kind permission, new), is declared by its JSON file's sidecar <name>.walls.yaml (the file's name without .json): a list of {match, wall, law, guards, revoke, reviewed, owner, dup-of}; match is the start of the rule's text, optionally led by \"[<list>] \" (hard_deny, soft_deny, ask); an entry that matches no rule is listed in unmatched",
	"11: a sidecar may also stand under a walls/ directory (<any>.walls.yaml) with each entry's file: naming the JSON it declares, so the declarations of a file kept by the Owner live outside it; a file-level point (git-hook, claude-hook, workflow) is excluded by not-a-wall: or control-of: in the file's first lines, as a wall is declared there",
	"12: a point is judged by the declaration found beside it (or the sidecar entry that matched it), kept on the point; rule 11 looked the declaration up by id and took the first, so a dup-of sharing its main wall's id was read as the main wall",
	"13: in config/actuation-policy.yaml a wall: declaration right above a namespace starts a wall of its own within its section and tier, up to the next such declaration (the rest merge as by rule 5)",
	"14: a declaration's law: is read to its clause when it names one (LAW-1.5, or an alias as LAW-1 五 / LAW-1 5); lands: <clause> kind: do|answer|prompt|measure on a comment line (or a sidecar entry's lands and kind) is kept as a landing point",
	"15: law: and lands: read every law code (DAO, CORE, LAW, ZONE); rule 14 read LAW and CORE only, so a ZONE clause could not land",
	"16: new kinds: refusal (a Go function that writes a refusing status, 401, 403, 409, 413, 423 or 429, or caps a request body; one wall per function, declared in the comment block above it), rbac (a Role or ClusterRole), network-policy (a NetworkPolicy), argo-project (an Argo AppProject), script (a non-zero exit of a release or landing script); and declared: a wall: declaration no point took is a wall of its own, so a gate no structure finds counts once its domain declares it",
	"17: a refusal is 401, 403, 413 or 429 (or a capped body): 409 and 423 answer a state that does not allow the request (a lease, a duplicate, a record's own author), not who asks, and make no wall by themselves; a manifest object (rbac, network-policy, argo-project) may be declared by a sidecar under walls/: file: names the manifest, match: its Kind/name whole, namespace: narrows it; a declaration in the manifest itself wins",
	"18: a declaration's blocks_as: (or a sidecar entry's blocks_as list) names the labels its blocks carry in the block records, <kind>:<label> with kind land_refused (the refusal id), ci_red (the failed task), deliver_failed (<pipeline>/<failed task> of a delivery), prod_refused (the failing condition) or action (the action id); blocks_as maps each label to its wall (a dup's to its main wall), a label claimed by two walls is listed in blocks_as_clash and mapped to neither, a malformed one in blocks_as_invalid",
	"19: a declaration's basis: (or a sidecar entry's basis) names what the wall is set on, comma-separated <source>[:<ref>]: a data record (incident:<YYYY-MM-DD>, regression:<id>, audit:<ref>, regret:<ref>, wall_blocks, guard_blocks) or six-class:CORE-1[.<n>] or irreversible; each wall carries its basis, based counts the walls (not dup) with a well-formed one, no_basis those without, basis_invalid names the malformed",
	"20: a tekton point carries its task: the name of the pipeline task (tasks[] or finally[]) its step runs in, or in a Task file the Task's metadata.name, so a CI run's failed task finds its wall",
	"21: a sidecar entry under walls/ with file: and wall: but no match: amends the declaration of that id in that file, whatever its kind (a Go file's too, so a file kept by the Owner need not change for it): its basis and blocks_as fill the declaration's when the declaration writes none; an amendment that finds no such declaration, gives neither field, or gives one the declaration already writes is listed in unmatched",
	"22: a declaration's tier: (or a sidecar entry's tier) is probe or block, block when it writes none (LAW-17 六): each wall carries its tier; probes counts the probes, which are not walls and so not in primary, based, no_basis, complete or overdue; a probe whose point fails the action by its structure (any point kind but declared: a refusal, a rule, a test, a pipeline step) or that names blocks_as is listed in declared_mismatch and read as a block; another tier word is listed in tier_invalid and read as a block; the not-a-wall points are counted apart in not_a_wall, neither probes nor walls",
	"23: a codeguard test that reports no finding as a failure (no t.Error, t.Errorf, t.Fail, require. or assert. in its body; t.Fatal, t.Fatalf, t.FailNow and helpers given t are read as setup that stops a test that cannot run) only records: declared tier: probe it is a probe, not a declared_mismatch (LAW-17 六 1, 六 4); a probe that still shows in the block records is the metrics line's declared-mismatch reading",
}

// WallLookback is how many lines above a point a declaration may stand.
const WallLookback = 8

var (
	// A declaration opens a comment line (or, in an auto-mode rule, stands in
	// its text) and its id has a dot ("preflight.shared-worktree-add"), so
	// prose ("policy: delivery") and bare references ("wall: 106") are not
	// declarations.
	declRe    = regexp.MustCompile(`(?:^\s*(?://+|#+|/\*+|\*+|--)\s*|^\s*|\s)(wall|policy):\s*([A-Za-z0-9_-]+\.[A-Za-z0-9_.:/-]*[A-Za-z0-9_-])`)
	commentRe = regexp.MustCompile(`^\s*(?://|#|/\*|\*|--)`)
	declLawRe = regexp.MustCompile(`\blaw:\s*((?:DAO|CORE|LAW|ZONE)-\d+)`)
	// declClauseRe reads a law: down to its clause: "LAW-1.5", or the
	// alias forms "LAW-1 五" and "LAW-1 5".
	declClauseRe = regexp.MustCompile(`\blaw:\s*((?:DAO|CORE|LAW|ZONE)-\d+)(?:\.(\d{1,2})\b|[ \t]+([一二三四五六七八九十]{1,3}|\d{1,2})(?:[^0-9.]|$))?`)
	landsRe      = regexp.MustCompile(`(?:^|\s)lands:\s*((?:DAO|CORE|LAW|ZONE)-\d+(?:\.\d{1,2})?)\s+kind:\s*(do|answer|prompt|measure)\b`)
	declDupRe    = regexp.MustCompile(`\bdup-of:\s*([A-Za-z0-9_.:/-]+)`)
	declOwnerRe  = regexp.MustCompile(`\bowner:\s*([a-z][a-z0-9-]*)`)
	declFieldRe  = regexp.MustCompile(`\b(law|guards|revoke|reviewed|owner|dup-of|blocks_as|basis|tier):\s*`)
	// blocksAsRe is one blocks_as label: the kinds of the block records
	// (evalreadings wall_blocks, approvalreadings wall-blocks).
	blocksAsRe = regexp.MustCompile(`^(land_refused|ci_red|deliver_failed|prod_refused|action):[A-Za-z0-9_.:/-]+$`)
	// basisRe is one basis: entry (rule 19): a data record, a six-class
	// clause or irreversible.
	basisRe      = regexp.MustCompile(`^(?:incident:\d{4}-\d{2}-\d{2}|(?:regression|audit|regret):[A-Za-z0-9_.:#/-]+|wall_blocks|guard_blocks|six-class:CORE-1(?:\.\d{1,2}| ?[一二三四五六七八九十]{1,3})?|irreversible)$`)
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
	// BlocksAs are the labels its blocks carry in the block records, as
	// written ("ci_red:test-api"); a malformed one is kept too and judged
	// by the reading (rule 18).
	BlocksAs []string `json:"blocks_as,omitempty"`
	// Basis is what the wall is set on, as written, one entry each
	// ("incident:2026-09-22", "six-class:CORE-1.3"); rule 19.
	Basis []string `json:"basis,omitempty"`
	// Tier is probe or block as written, "" for none (rule 22).
	Tier string `json:"tier,omitempty"`
	// Clause is the clause law: names, "LAW-1.5" or an alias as written
	// ("LAW-1 五"); "" when it names the law only (rule 14).
	Clause string `json:"clause,omitempty"`
	File   string `json:"file"`
	Line   int    `json:"line"`
}

// Landing is a lands: declaration: a clause landed by something other than
// a wall (s-land, LAW-1 ten).
type Landing struct {
	Clause string `json:"clause"`
	Kind   string `json:"kind"` // do, answer, prompt, measure
	File   string `json:"file"`
	Line   int    `json:"line"`
}

// clauseOf is the clause a law: text names, "" for the law only.
func clauseOf(text string) string {
	m := declClauseRe.FindStringSubmatch(text)
	switch {
	case m == nil:
		return ""
	case m[2] != "":
		return m[1] + "." + m[2]
	case m[3] != "":
		return m[1] + " " + m[3]
	}
	return ""
}

// landingsIn reads the lands: declarations of a file's comment lines.
func landingsIn(file string, lines []string) []Landing {
	var out []Landing
	for i, l := range lines {
		if !commentRe.MatchString(l) {
			continue
		}
		for _, m := range landsRe.FindAllStringSubmatch(l, -1) {
			out = append(out, Landing{Clause: m[1], Kind: m[2], File: file, Line: i + 1})
		}
	}
	return out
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
	// "not-a-wall" ("not-a-wall: <reason>" above it), or "registry" (a
	// RATCHETS.md row). Excluded points are listed apart and not counted.
	Excluded string `json:"excluded,omitempty"`
	// DupOf is a registration's link to the wall that implements it.
	DupOf string `json:"dup_of,omitempty"`
	// Target is the "<repo>:<path>" a registration's row names (rule 9).
	Target string `json:"target,omitempty"`
	// D is the declaration found beside this point, as written (rule 12).
	D *WallDecl `json:"d,omitempty"`
	// text is a JSON rule's text, matched against its sidecar (rule 10).
	text string
	// group splits a section's tier where a declaration starts a wall (rule 13).
	group int
	// Namespace is a manifest object's metadata.namespace, matched by a
	// sidecar entry's namespace (rule 17).
	Namespace string `json:"namespace,omitempty"`
	// RecordOnly is a codeguard test that reports no finding as a failure
	// (rule 23): declared tier: probe, it is read as a probe.
	RecordOnly bool `json:"record_only,omitempty"`
	// Task is a tekton point's task: the pipeline task its step runs in,
	// or the Task's metadata.name in a Task file (rule 20).
	Task string `json:"task,omitempty"`
}

// declare gives the point its declaration.
func (p *WallPoint) declare(d WallDecl) { p.Decl, p.D = d.ID, &d }

// undeclare takes it away (an excluded point).
func (p *WallPoint) undeclare() { p.Decl, p.D = "", nil }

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
	// Unmatched are the sidecar entries that match no rule (rule 10).
	Unmatched []string `json:"unmatched,omitempty"`
	// Lands are the lands: declarations (rule 14).
	Lands []Landing `json:"lands,omitempty"`
}

// sidecarEntry is one entry of a JSON file's <name>.walls.yaml.
type sidecarEntry struct {
	Match    string   `yaml:"match"`
	Wall     string   `yaml:"wall"`
	Law      string   `yaml:"law"`
	Guards   string   `yaml:"guards"`
	Revoke   string   `yaml:"revoke"`
	Reviewed string   `yaml:"reviewed"`
	Owner    string   `yaml:"owner"`
	DupOf    string   `yaml:"dup-of"`
	BlocksAs []string `yaml:"blocks_as"`
	Basis    string   `yaml:"basis"`
	Tier     string   `yaml:"tier"`
	// File names the JSON file declared, in a sidecar under walls/.
	File string `yaml:"file"`
	// Namespace narrows a match of a manifest object (Kind/name) to that
	// metadata.namespace (rule 17).
	Namespace string `yaml:"namespace"`
}

// sidecarItems are a sidecar's entries as nodes (for their lines).
func sidecarItems(raw []byte) []*yaml.Node {
	var doc yaml.Node
	if yaml.Unmarshal(raw, &doc) != nil || len(doc.Content) == 0 || doc.Content[0].Kind != yaml.SequenceNode {
		return nil
	}
	return doc.Content[0].Content
}

// centralSidecar is a sidecar under a walls/ directory: its entries name
// the file they declare.
func centralSidecar(f string) bool {
	return strings.HasSuffix(f, ".walls.yaml") && path.Base(path.Dir(f)) == "walls"
}

// sideItems are the entries of a sidecar under walls/ that name one file.
type sideItems struct {
	side  string
	items []*yaml.Node
}

// amendDecls applies the entries of the sidecars under walls/ that name a
// wall but no match (rule 21) to the declarations of file f and the points
// that carry them: basis and blocks_as fill a declaration's that writes none.
// It returns the sidecars' other entries and the amendments that did not
// land.
func amendDecls(f string, cs []sideItems, decls []WallDecl, points []WallPoint) ([]sideItems, []string) {
	var rest []sideItems
	var unmatched []string
	for _, c := range cs {
		var keep []*yaml.Node
		for _, n := range c.items {
			var e sidecarEntry
			if n.Decode(&e) != nil || e.Match != "" {
				keep = append(keep, n)
				continue
			}
			at := c.side + lineSuffix(n.Line) + " file " + f + " wall " + e.Wall
			basis := splitBasis(e.Basis)
			if len(basis) == 0 && len(e.BlocksAs) == 0 {
				unmatched = append(unmatched, at+" (amends neither basis nor blocks_as)")
				continue
			}
			hit, beside := false, false
			fill := func(d *WallDecl) {
				if d == nil || d.Kind != "wall" || d.ID != e.Wall {
					return
				}
				hit = true
				if len(basis) > 0 {
					if len(d.Basis) == 0 {
						d.Basis = basis
					} else {
						beside = true
					}
				}
				if len(e.BlocksAs) > 0 {
					if len(d.BlocksAs) == 0 {
						d.BlocksAs = e.BlocksAs
					} else {
						beside = true
					}
				}
			}
			for i := range decls {
				fill(&decls[i])
			}
			for i := range points {
				fill(points[i].D)
			}
			switch {
			case !hit:
				unmatched = append(unmatched, at+" (no declaration of that id there)")
			case beside:
				unmatched = append(unmatched, at+" (the declaration writes it beside)")
			}
		}
		if len(keep) > 0 {
			rest = append(rest, sideItems{c.side, keep})
		}
	}
	return rest, unmatched
}

// sidecarOf is the declaration file of a JSON file of rules.
func sidecarOf(file string) string { return strings.TrimSuffix(file, ".json") + ".walls.yaml" }

// applySidecar declares the points of a JSON file from its sidecar: each
// entry gives its wall to the points whose text starts with its match
// ("[<list>] " first narrows it to that list). It returns the declarations
// and the entries that matched nothing.
func applySidecar(side string, items []*yaml.Node, points []WallPoint) ([]WallDecl, []string) {
	var decls []WallDecl
	var unmatched []string
	for _, n := range items {
		var e sidecarEntry
		if n.Decode(&e) != nil || e.Match == "" || e.Wall == "" {
			continue
		}
		list, prefix := "", strings.TrimSpace(e.Match)
		if strings.HasPrefix(prefix, "[") {
			if i := strings.Index(prefix, "] "); i > 0 {
				list, prefix = prefix[1:i], strings.TrimSpace(prefix[i+2:])
			}
		}
		d := WallDecl{Kind: "wall", ID: e.Wall, DupOf: e.DupOf, Owner: e.Owner, Guards: e.Guards, Revoke: e.Revoke, BlocksAs: e.BlocksAs, Basis: splitBasis(e.Basis), Tier: strings.TrimSpace(e.Tier), File: side, Line: n.Line}
		if m := declLawRe.FindStringSubmatch("law: " + e.Law); m != nil {
			d.Law, d.Clause = m[1], clauseOf("law: "+e.Law)
		}
		if dateRe.MatchString(e.Reviewed) {
			d.Reviewed = e.Reviewed
		}
		hit := false
		for i := range points {
			p := &points[i]
			if p.text == "" || (list != "" && !strings.HasPrefix(p.Name, list+"[")) {
				continue
			}
			if accessKind(p.Kind) {
				// a manifest object: its Kind/name whole, and its namespace when the entry names one;
				// a declaration in the manifest itself wins (rule 17)
				if p.text != prefix || (e.Namespace != "" && p.Namespace != e.Namespace) {
					continue
				}
				hit = true
				if p.Decl == "" {
					p.declare(d)
				}
				continue
			}
			if !strings.HasPrefix(strings.TrimSpace(p.text), prefix) {
				continue
			}
			p.declare(d)
			hit = true
		}
		if !hit {
			unmatched = append(unmatched, side+lineSuffix(n.Line)+" match "+e.Match)
			continue
		}
		decls = append(decls, d)
	}
	return decls, unmatched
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
func fileHeadDecl(file string, lines []string) *WallDecl {
	for i := 0; i < len(lines) && i < 15; i++ {
		if d := declsIn(file, []string{lines[i]}); len(d) > 0 && d[0].Kind == "wall" {
			d[0].Line = i + 1
			return &d[0]
		}
	}
	return nil
}

// filePoint is a file-level point with its head's declaration.
func filePoint(kind, name, file string, lines []string) WallPoint {
	p := WallPoint{Kind: kind, Name: name, File: file, Line: 1}
	if d := fileHeadDecl(file, lines); d != nil {
		p.declare(*d)
	}
	return p
}

// fileLevel are the kinds whose point is a whole file, declared in its head.
var fileLevel = map[string]bool{"git-hook": true, "claude-hook": true, "workflow": true}

// fileHeadExcluded is "not-a-wall" or "control" when a comment line among
// a file's first lines says so, as fileHeadDecl reads a wall there.
func fileHeadExcluded(lines []string) string {
	for i := 0; i < len(lines) && i < 15; i++ {
		if !commentRe.MatchString(lines[i]) {
			continue
		}
		l := strings.ToLower(lines[i])
		switch {
		case strings.Contains(l, "not-a-wall:"):
			return "not-a-wall"
		case strings.Contains(l, "control-of:"):
			return "control"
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
				d.Law, d.Clause = lm[1], clauseOf(rest)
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
				case "blocks_as":
					d.BlocksAs = splitBlocksAs(v)
				case "basis":
					d.Basis = splitBasis(v)
				case "tier":
					if f := strings.Fields(v); len(f) > 0 {
						d.Tier = f[0]
					}
				}
			}
			out = append(out, d)
		}
	}
	return out
}

// splitBlocksAs reads a blocks_as: value: labels split by commas or spaces.
func splitBlocksAs(v string) []string {
	var out []string
	for _, f := range strings.FieldsFunc(v, func(r rune) bool { return r == ',' || r == ' ' || r == '\t' }) {
		out = append(out, strings.TrimRight(f, ".;"))
	}
	return out
}

// splitBasis reads a basis: value: entries split by commas (a six-class
// clause may hold a space, "CORE-1 三").
func splitBasis(v string) []string {
	var out []string
	for _, f := range strings.Split(v, ",") {
		if f = strings.TrimRight(strings.TrimSpace(f), ".;"); f != "" {
			out = append(out, f)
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
				p := WallPoint{Kind: "auto-mode", Name: list + "[" + itoa(i) + "]", File: file, text: text}
				if d := readDecls(file, []string{text}, true); len(d) > 0 && d[0].Kind == "wall" {
					d[0].Line = 0
					p.declare(d[0])
				}
				out = append(out, p)
			}
		}
	case base == "release-permissions.json":
		var doc map[string]any
		if json.Unmarshal(raw, &doc) != nil {
			return nil
		}
		asks, _ := doc["ask"].([]any)
		for i, r := range asks {
			if text, _ := r.(string); text != "" {
				out = append(out, WallPoint{Kind: "permission", Name: "ask[" + itoa(i) + "]", File: file, text: text})
			}
		}
	case strings.Contains(file, "/codeguard/") && strings.HasSuffix(base, "_test.go"):
		raw := inRawString(lines)
		for i, l := range lines {
			if raw[i] {
				continue // a "func Test" inside a backquoted string is text, not a test
			}
			if m := testFuncRe.FindStringSubmatch(l); m != nil {
				out = append(out, WallPoint{Kind: "codeguard", Name: m[1], File: file, Line: i + 1, RecordOnly: testRecordsOnly(lines, i, raw)})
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
				d[0].Line = i + 1
				p.declare(d[0])
				p.DupOf = d[0].DupOf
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
		out = append(out, filePoint("git-hook", file, file, lines))
	case strings.Contains(file, "claude/hooks/") && (path.Ext(file) == ".js" || path.Ext(file) == ".py") &&
		!strings.Contains(base, "test") && !strings.HasSuffix(base, ".test.js"):
		out = append(out, filePoint("claude-hook", base, file, lines))
	case (strings.Contains(file, ".gitea/workflows/") || strings.Contains(file, ".github/workflows/")) && (path.Ext(file) == ".yml" || path.Ext(file) == ".yaml"):
		out = append(out, filePoint("workflow", file, file, lines))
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
		out = append(out, accessPoints(file, lines)...)
		if strings.Contains(file, "k8s/cicd/") {
			out = append(out, tektonSteps(file, lines)...)
		}
	case file == "config/actuation-policy.yaml": // the one source; copies elsewhere (a Tekton task's) are mirrors
		section, ns := "", -1
		groups := map[string]int{}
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
				key := section + " " + m[3]
				if i > 0 {
					if d := declsIn(file, []string{lines[i-1]}); len(d) > 0 && d[0].Kind == "wall" {
						groups[key]++
					}
				}
				out = append(out, WallPoint{Kind: "action", Name: section + " (" + m[3] + ", " + m[2] + ")", File: file, Line: i + 1, group: groups[key]})
			}
		}
	case strings.Contains(file, "internal/releasepolicy/") && path.Ext(file) == ".go" && !strings.HasSuffix(base, "_test.go"):
		for i, l := range lines {
			t := strings.TrimSpace(l)
			if refusedRe.MatchString(l) && !strings.HasPrefix(t, "//") && !strings.HasPrefix(t, "func refused") {
				out = append(out, WallPoint{Kind: "releasepolicy", Name: base + ":" + itoa(i+1), File: file, Line: i + 1})
			}
		}
	case path.Ext(file) == ".go" && !strings.HasSuffix(base, "_test.go"):
		out = append(out, refusalPoints(file, lines)...)
	case gateScript(file):
		out = append(out, scriptPoints(file, lines)...)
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
				d[0].Line = j + 1
				out[i].declare(d[0])
				break
			}
		}
	}
	// Not walls: a positive control, or a point said not to be one.
	for i := range out {
		if out[i].Line == 0 {
			continue
		}
		if fileLevel[out[i].Kind] {
			if ex := fileHeadExcluded(lines); ex != "" {
				out[i].Excluded = ex
				out[i].undeclare()
			}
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
				out[i].undeclare()
				break
			}
		}
	}
	return append(out, declaredPoints(file, lines, out)...)
}

// tektonSteps are a Tekton file's check steps (a step whose name says check,
// guard, gate, freeze or verify).
func tektonSteps(file string, lines []string) []WallPoint {
	var out []WallPoint
	steps := -1
	// task is the pipeline task the lines are in (rule 20): an item name of
	// a tasks: or finally: list, or the Task's own metadata.name.
	task, tasks, item, meta := "", -1, -1, false
	for i, l := range lines {
		indent := len(l) - len(strings.TrimLeft(l, " "))
		t := strings.TrimSpace(l)
		if t == "---" {
			task, tasks, item, meta = "", -1, -1, false
		} else if t != "" && !strings.HasPrefix(t, "#") {
			switch {
			case indent == 0:
				meta = t == "metadata:"
			case meta && task == "" && strings.HasPrefix(t, "name:"):
				task = strings.Trim(strings.TrimSpace(strings.TrimPrefix(t, "name:")), `"'`)
			}
			if t == "tasks:" || t == "finally:" {
				tasks, item = indent, -1
			} else if tasks >= 0 && indent <= tasks && !strings.HasPrefix(t, "-") {
				tasks, item = -1, -1
			} else if tasks >= 0 && strings.HasPrefix(t, "-") && (item < 0 || indent == item) {
				item = indent
				if m := stepNameRe.FindStringSubmatch(l); m != nil {
					task = m[2]
				}
			}
		}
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
			out = append(out, WallPoint{Kind: "tekton", Name: m[2], File: file, Line: i + 1, Task: task})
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
		name := key
		key += "|" + itoa(p.group)
		if i, ok := at[key]; ok {
			if scope != "" {
				out[i].Name = strings.TrimSuffix(out[i].Name, ")") + ", " + scope + ")"
			}
			continue
		}
		p.Name = name + ")"
		if scope != "" {
			p.Name = name + ": " + scope + ")"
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
// A file that could not be read keeps nothing: the reading of the commit
// would lack every wall in it, and an unchanged commit is not read again, so
// the previous reading stays and the next round reads the commit again.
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
	// The sidecars under walls/, by the file their entries name.
	central := map[string][]sideItems{}
	unread, firstErr := 0, error(nil)
	failed := func(err error) {
		if unread++; firstErr == nil {
			firstErr = err
		}
	}
	for _, f := range t.Files {
		if !centralSidecar(f) {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil {
			failed(err)
			continue
		}
		if !ok {
			continue
		}
		byFile := map[string][]*yaml.Node{}
		var order []string
		for _, n := range sidecarItems(raw) {
			var e sidecarEntry
			if n.Decode(&e) != nil || e.Wall == "" {
				continue
			}
			if _, seen := byFile[e.File]; !seen {
				order = append(order, e.File)
			}
			byFile[e.File] = append(byFile[e.File], n)
		}
		for _, target := range order {
			central[target] = append(central[target], sideItems{f, byFile[target]})
		}
	}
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
		if err != nil {
			failed(err)
			continue
		}
		if !ok || len(raw) > RepoRefMaxBytes {
			continue
		}
		text := string(raw)
		lines := strings.Split(text, "\n")
		var decls []WallDecl
		if strings.Contains(text, "wall:") || strings.Contains(text, "policy:") {
			decls = declsIn(f, lines)
		}
		if strings.Contains(text, "lands:") {
			k.Lands = append(k.Lands, landingsIn(f, lines)...)
		}
		points := pointsIn(f, raw, lines)
		if cs := central[f]; len(cs) > 0 {
			rest, um := amendDecls(f, cs, decls, points)
			k.Unmatched = append(k.Unmatched, um...)
			if central[f] = rest; len(rest) == 0 {
				delete(central, f)
			}
		}
		if ext := path.Ext(f); len(points) > 0 && (ext == ".json" || ext == ".yaml" || ext == ".yml") {
			if ext == ".json" {
				side, ok, err := t.Read(sidecarOf(f))
				if err != nil {
					failed(err)
				}
				if err == nil && ok && len(side) > 0 {
					sd, um := applySidecar(sidecarOf(f), sidecarItems(side), points)
					decls = append(decls, sd...)
					k.Unmatched = append(k.Unmatched, um...)
				}
			}
			for _, c := range central[f] {
				sd, um := applySidecar(c.side, c.items, points)
				decls = append(decls, sd...)
				k.Unmatched = append(k.Unmatched, um...)
			}
			delete(central, f)
		}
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
	for target, cs := range central {
		for _, c := range cs {
			for _, n := range c.items {
				var e sidecarEntry
				_ = n.Decode(&e)
				what := " match " + e.Match
				if e.Match == "" {
					what = " wall " + e.Wall
				}
				k.Unmatched = append(k.Unmatched, c.side+lineSuffix(n.Line)+" file "+orNone(target)+" (no rules read there)"+what)
			}
		}
	}
	if unread > 0 {
		slog.Warn("catalog: walls not kept, files not read", "repo", repo, "commit", t.Commit, "unread", unread, "err", firstErr)
		return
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

// BasisCounts is one domain's share of Based and NoBasis.
type BasisCounts struct {
	Based   int `json:"based"`
	NoBasis int `json:"no_basis"`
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
	Guards   string   `json:"guards,omitempty"`
	Revoke   string   `json:"revoke,omitempty"`
	Reviewed string   `json:"reviewed,omitempty"`
	BlocksAs []string `json:"blocks_as,omitempty"`
	Basis    []string `json:"basis,omitempty"`
	// Task is a tekton wall's pipeline task (rule 20).
	Task string `json:"task,omitempty"`
	// Tier is probe or block as the reading takes it; TierDeclared the
	// declaration's word when the reading does not take it (rule 22).
	Tier         string `json:"tier"`
	TierDeclared string `json:"tier_declared,omitempty"`
	Complete     bool   `json:"complete"`
	FirstSeen    string `json:"first_seen,omitempty"`
	Overdue      bool   `json:"overdue"`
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

// repoClaim is the domain the map's review claims a whole repository for; with
// no review, and no ownership table of the repository's own, the domain its
// row of the repository registry names.
func (s *Scanner) repoClaim(repo string) string {
	claims := map[string]map[string]Review{}
	if raw, err := s.kept().Read(keptOthers); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &claims)
	}
	if c, ok := claims[repo]["."]; ok && c.Verdict == VerdictClaim {
		return c.Domain
	} else if ok {
		return ""
	}
	if o, err := s.lastOwners(repo); err != nil || o == nil || o.HasTable {
		return ""
	}
	if r := s.registryClaim(repo); r != nil {
		return r.Domain
	}
	return ""
}

// OutOfScopeDomain is the domain whose repositories the law review leaves
// out (#809: the review covers the multi-agent architecture's repositories).
const OutOfScopeDomain = "payload"

// WallsCoverage is what the walls reading covers and what it misses.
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
	{Kind: "auto-mode", Read: true, Source: "*.autoMode.json hard_deny, soft_deny, ask; declared in the text or in <name>.walls.yaml beside it"},
	{Kind: "permission", Read: true, Source: "release-permissions.json ask; declared in release-permissions.walls.yaml beside it"},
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
	{Kind: "refusal", Read: true, Source: "Go functions that write 401, 403, 413 or 429 or call http.MaxBytesReader, outside the actions and release policy packages (read as action and releasepolicy)"},
	{Kind: "rbac", Read: true, Source: "Roles and ClusterRoles in the manifests under k8s/; declared beside the object or by a sidecar under walls/ (file, match Kind/name, namespace)"},
	{Kind: "network-policy", Read: true, Source: "NetworkPolicies in the manifests under k8s/"},
	{Kind: "argo-project", Read: true, Source: "Argo AppProjects in the manifests under k8s/"},
	{Kind: "script", Read: true, Source: "non-zero exits of the shell scripts under scripts/release/ and scripts/landing/"},
	{Kind: "declared", Read: true, Source: "a wall: declaration no point took, in any file the wall sources hold"},
	{Kind: "client-check", Read: false, Source: "refusals in the MCP server, the Console, the ui library and the UI engine (TypeScript)",
		Note: "not read by structure: a client's refusal stands in front of the server's, which is read as refusal; one that refuses what the server would let through counts once declared with wall: (kind declared)"},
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
	// Unmatched are the sidecar entries that match no rule (rule 10):
	// a declaration pointing at nothing, "<file>:<line> match <match>".
	Unmatched []string `json:"unmatched"`
	// Orphans, Stale and Broken name what to fix, "<kind> <name> (<file>:<line>)".
	Orphans    []string `json:"orphans"`
	StaleList  []string `json:"stale_list"`
	BrokenList []string `json:"broken_list"`
	// BlocksAs maps a block record's label, "<kind>:<label>", to the wall
	// it stands for (rule 18), so the blocks are counted by wall and by
	// law; BlocksAsClash names the labels two walls claim, BlocksAsInvalid
	// the malformed ones, "<label> <where>".
	BlocksAs        map[string]string `json:"blocks_as"`
	BlocksAsClash   []string          `json:"blocks_as_clash"`
	BlocksAsInvalid []string          `json:"blocks_as_invalid"`
	// Based counts the walls (not dup) whose basis is well formed, of
	// Primary; NoBasis those with none; BasisInvalid names the malformed
	// entries, "<entry> <kind> <name> (<where>)" (rule 19).
	Based        int      `json:"based"`
	NoBasis      int      `json:"no_basis"`
	BasisInvalid []string `json:"basis_invalid"`
	// BasisByDomain splits Based and NoBasis by the wall's owner
	// ("unclaimed" for none), so a domain reads its own walls' basis.
	BasisByDomain map[string]BasisCounts `json:"basis_by_domain"`
	// Probes counts the probes; DeclaredMismatch names the probes read as
	// blocks, TierInvalid the tier words that are neither; NotAWall counts
	// the not-a-wall points (rule 22).
	Probes           int      `json:"probes"`
	DeclaredMismatch []string `json:"declared_mismatch"`
	TierInvalid      []string `json:"tier_invalid"`
	NotAWall         int      `json:"not_a_wall"`
}

func newWallsReading() WallsReading {
	return WallsReading{Rule: WallsRule, Rules: WallsRules, Repos: map[string]time.Time{}, ByKind: map[string]WallCounts{}, ByDomain: map[string]WallCounts{},
		Orphans: []string{}, StaleList: []string{}, BrokenList: []string{}, ExcludedList: []string{}, List: []WallRow{}, OverdueList: []string{}, RegisteredUnlinked: []string{}, UnlinkedByDomain: map[string]int{}, Unmatched: []string{},
		BlocksAs: map[string]string{}, BlocksAsClash: []string{}, BlocksAsInvalid: []string{}, BasisInvalid: []string{}, BasisByDomain: map[string]BasisCounts{},
		DeclaredMismatch: []string{}, TierInvalid: []string{}}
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
		w.Unmatched = append(w.Unmatched, k.Unmatched...)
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
		for _, pt := range k.Points {
			if pt.D != nil && pt.D.DupOf == "" {
				mainIDs[pt.D.ID] = true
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
	var claims []blockClaim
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
				if pt.Excluded == "not-a-wall" {
					w.NotAWall++
				}
				w.Excluded++
				w.ExcludedList = append(w.ExcludedList, where+" "+pt.Excluded)
				continue
			}
			d, declared := declByID[pt.Decl]
			if pt.D != nil {
				d, declared = *pt.D, true
			}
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
			tier, tierDeclared := "block", ""
			switch {
			case d.Tier == "" || d.Tier == "block":
			case d.Tier != "probe":
				tierDeclared = d.Tier
				w.TierInvalid = append(w.TierInvalid, d.Tier+" "+where)
			case (pt.Kind != "declared" && !pt.RecordOnly) || len(d.BlocksAs) > 0:
				tierDeclared = d.Tier
				w.DeclaredMismatch = append(w.DeclaredMismatch, where+" declared probe, "+mismatchWhy(pt.Kind, d.BlocksAs))
			default:
				tier = "probe"
				w.Probes++
			}
			w.List = append(w.List, WallRow{Tier: tier, TierDeclared: tierDeclared, Kind: pt.Kind, Name: pt.Name, ID: pt.Decl, Law: d.Law, State: state, Owner: owner,
				Where: k.Repo + ":" + pt.File + lineSuffix(pt.Line), Guards: d.Guards, Revoke: d.Revoke, Reviewed: d.Reviewed, BlocksAs: d.BlocksAs, Basis: d.Basis, Task: pt.Task})
			if len(d.BlocksAs) > 0 {
				wall := d.ID
				if d.DupOf != "" {
					wall = d.DupOf
				}
				claims = append(claims, blockClaim{d.BlocksAs, wall, k.Repo + ":" + pt.File + lineSuffix(pt.Line)})
			}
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
	mapBlocksAs(&w, claims)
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
		sort.Strings(r.Unmatched)
	}
	p.ByKind = nil
	return w, p
}

// blockClaim is one wall's blocks_as labels and where it is declared.
type blockClaim struct {
	labels []string
	wall   string
	where  string
}

// mapBlocksAs fills w.BlocksAs from the claims (rule 18): a label claimed by
// two walls maps to neither and is listed as a clash.
func mapBlocksAs(w *WallsReading, claims []blockClaim) {
	owners := map[string]map[string]bool{}
	for _, c := range claims {
		for _, l := range c.labels {
			if !blocksAsRe.MatchString(l) {
				w.BlocksAsInvalid = append(w.BlocksAsInvalid, l+" "+c.where)
				continue
			}
			if owners[l] == nil {
				owners[l] = map[string]bool{}
			}
			owners[l][c.wall] = true
		}
	}
	for l, ws := range owners {
		if len(ws) == 1 {
			for id := range ws {
				w.BlocksAs[l] = id
			}
			continue
		}
		ids := make([]string, 0, len(ws))
		for id := range ws {
			ids = append(ids, id)
		}
		sort.Strings(ids)
		w.BlocksAsClash = append(w.BlocksAsClash, l+" "+strings.Join(ids, ", "))
	}
	sort.Strings(w.BlocksAsClash)
	sort.Strings(w.BlocksAsInvalid)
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
	if w.BasisByDomain == nil {
		w.BasisByDomain = map[string]BasisCounts{}
	}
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
		if r.State == "dup" || r.Tier == "probe" {
			continue
		}
		w.Primary++
		r.Complete = r.Law != "" && r.Guards != "" && r.Revoke != "" && r.Owner != ""
		good := len(r.Basis) > 0
		for _, b := range r.Basis {
			if !basisRe.MatchString(b) {
				good = false
				w.BasisInvalid = append(w.BasisInvalid, b+" "+r.Kind+" "+r.Name+" ("+r.Where+")")
			}
		}
		owner := r.Owner
		if owner == "" {
			owner = "unclaimed"
		}
		bc := w.BasisByDomain[owner]
		switch {
		case good:
			w.Based++
			bc.Based++
		case len(r.Basis) == 0:
			w.NoBasis++
			bc.NoBasis++
		}
		w.BasisByDomain[owner] = bc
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
	sort.Strings(w.BasisInvalid)
	sort.Strings(w.DeclaredMismatch)
	sort.Strings(w.TierInvalid)
}

// mismatchWhy says why a declared probe is read as a block (rule 22).
// testFailRe matches a call in a Go test body that reports a finding as a
// failure: t.Error, t.Errorf, t.Fail, or a require/assert helper. t.Fatal,
// t.Fatalf, t.FailNow and helpers given t are setup that stops a test that
// cannot run (a table that did not load), not a finding: a record-only
// gate keeps them (rule 23).
var testFailRe = regexp.MustCompile(`\bt\.(Error|Errorf|Fail)\b|\b(require|assert)\.`)

// testRecordsOnly says whether the test starting at lines[at] reports no
// finding as a failure: no line of its body, up to the closing brace at
// column 0, matches testFailRe. A body that never closes is read as
// failing.
func testRecordsOnly(lines []string, at int, raw []bool) bool {
	for i := at + 1; i < len(lines); i++ {
		if raw[i] {
			continue
		}
		l := lines[i]
		if strings.HasPrefix(l, "}") {
			return true
		}
		code := l
		if k := strings.Index(code, "//"); k >= 0 {
			code = code[:k]
		}
		if testFailRe.MatchString(code) {
			return false
		}
	}
	return false
}

func mismatchWhy(kind string, blocksAs []string) string {
	if len(blocksAs) > 0 {
		return "names blocks_as " + strings.Join(blocksAs, ", ")
	}
	return "a " + kind + " point fails the action"
}

func lineSuffix(n int) string {
	if n <= 0 {
		return ""
	}
	return ":" + itoa(n)
}
