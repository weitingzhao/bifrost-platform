package catalog

import (
	"encoding/json"
	"log/slog"
	"path"
	"regexp"
	"sort"
	"strings"
	"time"

	"gopkg.in/yaml.v3"
)

// What a repository's main holds (LAW-18 two, #812; reading LAW-18 s1):
// every file is code and its tests,
// configuration, a document for the users of the thing, or a governance
// file; anything else is outside the four and has a home elsewhere (the
// platform's stores). The governance files and the paths that are not a
// home are the list kept by the legislation domain (bifrost-trade-infra
// agent-config/homes.yaml, named by the index's class home); code,
// configuration and documents are told by path and type, by the rule below
// (HomesRule), which the reading names with the list's version. Only the
// repositories in the review's scope are read (ruling #809). Measures only.

// HomesRule is the version of how a file is put in a class; HomesRules say
// what each version does.
const HomesRule = 1

var HomesRules = []string{
	"1 (11-30): governance by the list's governance_files; outside by its not_a_home; documents are README* and files under docs/ (any depth); code is source, scripts, styles, pages, assets and build files by type (.go .ts .tsx .js .mjs .cjs .jsx .py .sh .bash .sql .css .scss .html .svg .png .jpg .jpeg .gif .ico .webp .woff .woff2 .ttf .awk .tf, Dockerfile*, Makefile, go.mod, go.sum, *_test.*, anything under testdata/ or fixtures/); configuration is .yaml .yml .json .toml .ini .env .conf .cfg .lock .allow .service .timer .sha256 .tsv, .txt under config/ or k8s/, dotfiles (.gitignore, .editorconfig, .husky/*, .github/*, .gitea/*), lock files; any other file (a .md outside docs/, a note, a dump) is outside the four",
}

const keptHomesList = "homes-list"
const keptHomesPrefix = "homes-"

// HomesList is the list of homes (agent-config/homes.yaml) as the scan read it.
type HomesList struct {
	Repo            string   `json:"repo"`
	Commit          string   `json:"commit"`
	Version         int      `json:"version" yaml:"version"`
	GovernanceFiles []string `json:"governance_files" yaml:"governance_files"`
	NotAHome        []string `json:"not_a_home" yaml:"not_a_home"`
}

// keepHomesList keeps the list when repo is the one the index names for
// class home.
func (s *Scanner) keepHomesList(repo string, t Tree) {
	src, file, ok := s.classSource("home")
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil || !found {
		return
	}
	var l HomesList
	if err := yaml.Unmarshal(raw, &l); err != nil {
		slog.Warn("catalog: homes list", "err", err)
		return
	}
	l.Repo, l.Commit = repo, t.Commit
	if out, err := json.Marshal(l); err == nil {
		_ = s.kept().Write(keptHomesList, out)
	}
}

// globRe turns a list path ("agent-config/work/**", "CLAUDE.md",
// "a/*.md") into a regexp: ** any depth, * within one name.
func globRe(g string) *regexp.Regexp {
	var b strings.Builder
	b.WriteString("^")
	for i := 0; i < len(g); i++ {
		switch {
		case strings.HasPrefix(g[i:], "**"):
			b.WriteString(".*")
			i++
		case g[i] == '*':
			b.WriteString("[^/]*")
		default:
			b.WriteString(regexp.QuoteMeta(string(g[i])))
		}
	}
	b.WriteString("$")
	return regexp.MustCompile(b.String())
}

func matchAny(res []*regexp.Regexp, f string) bool {
	for _, r := range res {
		if r.MatchString(f) {
			return true
		}
	}
	return false
}

var (
	codeExt = map[string]bool{".go": true, ".ts": true, ".tsx": true, ".js": true, ".mjs": true, ".cjs": true, ".jsx": true,
		".py": true, ".sh": true, ".bash": true, ".sql": true, ".css": true, ".scss": true, ".html": true, ".svg": true,
		".png": true, ".jpg": true, ".jpeg": true, ".gif": true, ".ico": true, ".webp": true, ".woff": true, ".woff2": true,
		".ttf": true, ".awk": true, ".tf": true}
	configExt = map[string]bool{".yaml": true, ".yml": true, ".json": true, ".toml": true, ".ini": true, ".env": true,
		".conf": true, ".cfg": true, ".lock": true, ".allow": true, ".service": true, ".timer": true, ".sha256": true, ".tsv": true}
)

// homeClass is one file's class: code, config, docs, governance, outside.
func homeClass(f string, gov, notHome []*regexp.Regexp) string {
	base := path.Base(f)
	ext := strings.ToLower(path.Ext(base))
	switch {
	case matchAny(notHome, f):
		return "outside"
	case matchAny(gov, f):
		return "governance"
	case strings.HasPrefix(strings.ToUpper(base), "README"), strings.HasPrefix(f, "docs/"), strings.Contains(f, "/docs/"):
		return "docs"
	case codeExt[ext], strings.HasPrefix(base, "Dockerfile"), base == "Makefile", base == "go.mod", base == "go.sum",
		strings.Contains(base, "_test.") || strings.Contains(base, ".test."), isHook(f),
		strings.Contains("/"+f, "/testdata/"), strings.Contains("/"+f, "/fixtures/"):
		return "code"
	case configExt[ext], strings.HasPrefix(base, "."), strings.HasPrefix(f, ".husky/"), strings.HasPrefix(f, ".github/"),
		strings.HasPrefix(f, ".gitea/"), strings.HasSuffix(base, ".lock"), base == "package-lock.json",
		ext == ".txt" && (strings.HasPrefix(f, "config/") || strings.Contains(f, "/config/") || strings.HasPrefix(f, "k8s/")):
		return "config"
	}
	return "outside"
}

// RepoHomes is one repository's files by class.
type RepoHomes struct {
	Repo    string         `json:"repo"`
	Commit  string         `json:"commit"`
	At      time.Time      `json:"at"`
	Total   int            `json:"total"`
	ByClass map[string]int `json:"by_class"`
	// OutsideByDir counts the files outside the four by their top two
	// directories, the places to sort first.
	OutsideByDir map[string]int `json:"outside_by_dir"`
}

// keepHomes classes repo's files when it is in the review's scope.
//
// lands: LAW-18.2 kind: measure
func (s *Scanner) keepHomes(repo string, t Tree, now time.Time) {
	raw, err := s.kept().Read(keptHomesList)
	if err != nil || raw == nil {
		return
	}
	var l HomesList
	if json.Unmarshal(raw, &l) != nil {
		return
	}
	if s.repoClaim(repo) == OutOfScopeDomain {
		return
	}
	var gov, notHome []*regexp.Regexp
	for _, g := range l.GovernanceFiles {
		gov = append(gov, globRe(g))
	}
	for _, g := range l.NotAHome {
		notHome = append(notHome, globRe(g))
	}
	h := RepoHomes{Repo: repo, Commit: t.Commit, At: now.UTC(), ByClass: map[string]int{}, OutsideByDir: map[string]int{}}
	for _, f := range t.Files {
		c := homeClass(f, gov, notHome)
		h.Total++
		h.ByClass[c]++
		if c == "outside" {
			parts := strings.SplitN(f, "/", 3)
			dir := "(root)"
			if len(parts) == 2 {
				dir = parts[0]
			} else if len(parts) == 3 {
				dir = parts[0] + "/" + parts[1]
			}
			h.OutsideByDir[dir]++
		}
	}
	if out, err := json.Marshal(h); err == nil {
		_ = s.kept().Write(keptHomesPrefix+repo, out)
	}
}

// HomesReading is status.homes.
type HomesReading struct {
	Rule        int            `json:"rule"`
	Rules       []string       `json:"rules"`
	ListVersion int            `json:"list_version"`
	ListAt      string         `json:"list_at"` // "<repo>@<commit>"
	Total       int            `json:"total"`
	ByClass     map[string]int `json:"by_class"`
	Outside     int            `json:"outside"`
	Repos       []RepoHomes    `json:"repos"`
	OutOfScope  []string       `json:"out_of_scope"`
}

// homes gathers the kept classes of the repositories in scope; nil before
// the list was read.
func (s *Scanner) homes() *HomesReading {
	raw, err := s.kept().Read(keptHomesList)
	if err != nil || raw == nil {
		return nil
	}
	var l HomesList
	if json.Unmarshal(raw, &l) != nil {
		return nil
	}
	r := &HomesReading{Rule: HomesRule, Rules: HomesRules, ListVersion: l.Version, ListAt: l.Repo + "@" + l.Commit,
		ByClass: map[string]int{}, Repos: []RepoHomes{}, OutOfScope: []string{}}
	for _, repo := range s.repoNames() {
		if s.repoClaim(repo) == OutOfScopeDomain {
			r.OutOfScope = append(r.OutOfScope, repo)
			continue
		}
		raw, err := s.kept().Read(keptHomesPrefix + repo)
		var h RepoHomes
		if err != nil || raw == nil || json.Unmarshal(raw, &h) != nil {
			continue
		}
		r.Repos = append(r.Repos, h)
		r.Total += h.Total
		for c, n := range h.ByClass {
			r.ByClass[c] += n
		}
	}
	r.Outside = r.ByClass["outside"]
	sort.Slice(r.Repos, func(i, j int) bool { return r.Repos[i].Repo < r.Repos[j].Repo })
	sort.Strings(r.OutOfScope)
	return r
}
