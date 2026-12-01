package catalog

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"path"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// How much of a repository each of the map's checks read, reported to the
// evaluation domain's checkup coverage (POST /api/v1/readings/checkup-coverage)
// once per repository, commit and rule. The evaluation domain lists the tree
// itself and computes what should have been read from the exclusions; the
// map states what it read and every file it left out as a glob with a
// reason. Only the universe's repositories are reported: foundation and
// shared tiers, payload left out (#809).

// CoverageRule is the version of how the coverage is stated; it is part of
// every record's rule.
const CoverageRule = 1

// CoverageMaxExcluded is the most globs one record carries (the evaluation
// domain's limit).
const CoverageMaxExcluded = 50

// Coverage is one record: what the item read of repo at commit.
type Coverage struct {
	Item        string             `json:"item"`
	Rule        string             `json:"rule"`
	Repo        string             `json:"repo"`
	Commit      string             `json:"commit"`
	FilesSHA256 string             `json:"files_sha256"`
	Read        int                `json:"read"`
	Excluded    []CoverageExcluded `json:"excluded,omitempty"`
	CheckedAt   time.Time          `json:"checked_at"`
}

// CoverageExcluded is a glob of files left out and why.
type CoverageExcluded struct {
	Glob string `json:"glob"`
	Why  string `json:"why"`
}

const keptCoverageSentPrefix = "coverage-sent-"

// Reasons the walls scan leaves a file out.
const (
	whyOutsideWallRoots = "outside the directories the index names for walls and policies"
	whyNotWallType      = "not a file type walls are declared in"
	whyTestData         = "test data, fixtures, generated files or node_modules: not scanned for walls"
)

// filesSHA256 is the digest the evaluation domain compares: sha256 (hex) of
// the paths sorted and joined by "\n".
func filesSHA256(files []string) string {
	sorted := append([]string(nil), files...)
	sort.Strings(sorted)
	h := sha256.Sum256([]byte(strings.Join(sorted, "\n")))
	return hex.EncodeToString(h[:])
}

// wallsRead are the files the walls scan reads under roots.
func wallsRead(roots []string, files []string) map[string]bool {
	read := map[string]bool{}
	for _, f := range files {
		if !wallFile(f) {
			continue
		}
		for _, r := range roots {
			if r == "" || f == r || strings.HasPrefix(f, r+"/") {
				read[f] = true
				break
			}
		}
	}
	return read
}

// testDataGlobs are the paths wallFile leaves out wherever they stand.
var testDataGlobs = []string{"**/node_modules/**", "**/testdata/**", "**/fixtures/**", "**/__tests__/**", "**/*.generated.*"}

// excludedOf states every file of files not in read as globs: the largest
// directories none of whose files is read, then file types none of whose
// files is read, the test data patterns, and the files left. A glob never
// matches a read file. ok is false when that takes more than
// CoverageMaxExcluded globs.
func excludedOf(files []string, read map[string]bool, roots []string) ([]CoverageExcluded, bool) {
	// A directory is all unread when none of its files is read.
	hasRead := map[string]bool{}
	for f := range read {
		for d := path.Dir(f); d != "."; d = path.Dir(d) {
			hasRead[d] = true
		}
	}
	underRoot := func(p string) bool {
		for _, r := range roots {
			if r == "" || p == r || strings.HasPrefix(p, r+"/") {
				return true
			}
		}
		return false
	}
	var out []CoverageExcluded
	seen := map[string]bool{}
	add := func(g, why string) {
		if !seen[g] {
			seen[g] = true
			out = append(out, CoverageExcluded{Glob: g, Why: why})
		}
	}
	// A pattern is kept only when it matches no read file.
	clean := func(g string) bool {
		re := coverageGlobRe(g)
		for f := range read {
			if re.MatchString(f) {
				return false
			}
		}
		return true
	}
	testData := func(f string) bool {
		for _, g := range testDataGlobs {
			if coverageGlobRe(g).MatchString(f) && (seen[g] || clean(g)) {
				add(g, whyTestData)
				return true
			}
		}
		return false
	}
	var left []string
	for _, f := range files {
		if read[f] || testData(f) {
			continue
		}
		// The topmost directory of f with no read file.
		parts := strings.Split(f, "/")
		top := ""
		for i := 1; i < len(parts); i++ {
			d := strings.Join(parts[:i], "/")
			if !hasRead[d] {
				top = d
				break
			}
		}
		if top != "" && !strings.ContainsAny(top, "*?") {
			why := whyOutsideWallRoots
			if underRoot(top) {
				why = whyNotWallType
			}
			add(top+"/**", why)
			continue
		}
		left = append(left, f)
	}
	var rest []string
	exts := map[string]bool{}
	for _, f := range left {
		if e := path.Ext(path.Base(f)); e != "" && !strings.ContainsAny(e, "*?") {
			g := "**/*" + e
			if exts[g] || (!seen[g] && clean(g)) {
				exts[g] = true
				why := whyNotWallType
				if wallFile("x" + e) {
					why = whyOutsideWallRoots
				}
				add(g, why)
				continue
			}
		}
		rest = append(rest, f)
	}
	// The files left, by directory: "<dir>/*" when no file directly in it is
	// read, else the file itself.
	for _, f := range rest {
		g, dir := f, path.Dir(f)
		if !strings.ContainsAny(dir, "*?") {
			if dir == "." {
				g = "*"
			} else {
				g = dir + "/*"
			}
			if !seen[g] && !clean(g) {
				g = f
			}
		}
		why := whyOutsideWallRoots
		if underRoot(f) {
			why = whyNotWallType
		}
		add(g, why)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Glob < out[j].Glob })
	return out, len(out) <= CoverageMaxExcluded
}

// coverageGlobRe is the evaluation domain's glob syntax: "**/" zero or more
// directories, "**" elsewhere any characters, "*" any but "/", "?" one but
// "/".
func coverageGlobRe(g string) *regexp.Regexp {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(g); {
		switch {
		case strings.HasPrefix(g[i:], "**/"):
			b.WriteString("(?:.*/)?")
			i += 3
		case strings.HasPrefix(g[i:], "**"):
			b.WriteString(".*")
			i += 2
		case g[i] == '*':
			b.WriteString("[^/]*")
			i++
		case g[i] == '?':
			b.WriteString("[^/]")
			i++
		default:
			b.WriteString(regexp.QuoteMeta(g[i : i+1]))
			i++
		}
	}
	b.WriteString("$")
	return regexp.MustCompile(b.String())
}

// coverageOf is the round's four records for repo: walls and landing read
// the files under the wall roots of a wall file type (landing reads the
// lands: of the same files), homes and claims class every file.
func (s *Scanner) coverageOf(repo string, t Tree, now time.Time) []Coverage {
	digest := filesSHA256(t.Files)
	base := func(item, rule string) Coverage {
		return Coverage{Item: item, Rule: "map coverage " + strconv.Itoa(CoverageRule) + "; " + rule, Repo: repo, Commit: t.Commit, FilesSHA256: digest, CheckedAt: now.UTC()}
	}
	var out []Coverage
	roots := s.wallRoots(repo)
	read := wallsRead(roots, t.Files)
	excluded, ok := excludedOf(t.Files, read, roots)
	if ok {
		w := base("walls", "walls rule "+strconv.Itoa(WallsRule))
		w.Read, w.Excluded = len(read), excluded
		l := base("landing", "landing rule "+strconv.Itoa(LandingRule)+", walls rule "+strconv.Itoa(WallsRule))
		l.Read, l.Excluded = len(read), excluded
		out = append(out, w, l)
	} else {
		slog.Warn("catalog: coverage of walls takes too many globs", "repo", repo, "globs", len(excluded))
	}
	h := base("homes", "homes rule "+strconv.Itoa(HomesRule))
	h.Read = len(t.Files)
	c := base("claims", "claims rule "+strconv.Itoa(ClaimsRule))
	c.Read = len(t.Files)
	return append(out, h, c)
}

// inUniverse says whether repo is one the universe checks.
func (s *Scanner) inUniverse(repo string) bool {
	if s.repoClaim(repo) == OutOfScopeDomain {
		return false
	}
	raw, err := s.kept().Read(keptRepoRegistry)
	if err != nil || raw == nil {
		return false
	}
	var k keptRepoRows
	if json.Unmarshal(raw, &k) != nil {
		return false
	}
	for _, r := range k.Rows {
		if r.Name == repo {
			return UniverseTiers[r.Tier]
		}
	}
	return false
}

// reportCoverage hands the round's records for repo to s.Coverage, each once
// per commit and rule: a record the sink refused is handed again next round.
func (s *Scanner) reportCoverage(ctx context.Context, repo string, t Tree, now time.Time) {
	if s.Coverage == nil || !s.inUniverse(repo) {
		return
	}
	sent := map[string]string{}
	if raw, err := s.kept().Read(keptCoverageSentPrefix + repo); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &sent)
	}
	changed := false
	for _, c := range s.coverageOf(repo, t, now) {
		key := c.Commit + " " + c.Rule
		if sent[c.Item] == key {
			continue
		}
		if err := s.Coverage(ctx, c); err != nil {
			slog.Warn("catalog: coverage not recorded", "repo", repo, "item", c.Item, "err", err)
			continue
		}
		sent[c.Item], changed = key, true
	}
	if changed {
		if out, err := json.Marshal(sent); err == nil {
			_ = s.kept().Write(keptCoverageSentPrefix+repo, out)
		}
	}
}
