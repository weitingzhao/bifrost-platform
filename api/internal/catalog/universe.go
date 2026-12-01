package catalog

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"sort"
	"strings"
	"time"
)

// What every checkup reads (LAW-10: one map; LAW-1 ten: measure): the
// universe is the repositories the registry puts in the foundation and
// shared tiers that the map does not claim for payload, each at the main
// commit this round read and with all its files. Each checkup reports, per
// repository, what it read of that universe and what it left out and why;
// status.checkup_coverage is the item x repository matrix. A cell is
// complete when every file is read or excluded with a reason, and fresh
// when its commit is the one in the universe. Measures only.

// UniverseTiers are the registry tiers whose repositories are checked.
var UniverseTiers = map[string]bool{"foundation": true, "shared": true}

const keptUniversePrefix = "universe-"

// UniverseRepo is one repository of the universe as this round read it.
type UniverseRepo struct {
	Repo   string    `json:"repo"`
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
	Files  int       `json:"files"`
	// FilesSHA256 is the sha256 of the sorted file paths, one per line, so
	// a checkup that clones repo@commit can tell it reads the same files.
	FilesSHA256 string `json:"files_sha256"`
	// Walls are the counts of the walls scan over these files: read, and
	// excluded by reason.
	WallsRead     int            `json:"walls_read"`
	WallsExcluded map[string]int `json:"walls_excluded,omitempty"`
}

// keepUniverse keeps repo's file count and digest and how the walls scan
// covers them.
func (s *Scanner) keepUniverse(repo string, t Tree, now time.Time) {
	files := append([]string(nil), t.Files...)
	sort.Strings(files)
	h := sha256.Sum256([]byte(strings.Join(files, "\n")))
	u := UniverseRepo{Repo: repo, Commit: t.Commit, At: now.UTC(), Files: len(files), FilesSHA256: hex.EncodeToString(h[:]), WallsExcluded: map[string]int{}}
	roots := s.wallRoots(repo)
	for _, f := range files {
		under := false
		for _, r := range roots {
			if r == "" || f == r || strings.HasPrefix(f, r+"/") {
				under = true
				break
			}
		}
		switch {
		case !under:
			u.WallsExcluded["outside the index's wall and policy sources"]++
		case !wallFile(f):
			u.WallsExcluded["a type the walls scan does not read (not source, configuration or a hook)"]++
		default:
			u.WallsRead++
		}
	}
	if out, err := json.Marshal(u); err == nil {
		if err := s.kept().Write(keptUniversePrefix+repo, out); err != nil {
			slog.Warn("catalog: keep universe", "repo", repo, "err", err)
		}
	}
}

// UniverseDoc is GET /api/v1/catalog/universe.
type UniverseDoc struct {
	Version int            `json:"version"`
	Tiers   []string       `json:"tiers"`
	Repos   []UniverseRepo `json:"repos"`
	// Left are the organization's other repositories and why each is not
	// in the universe ("payload", "tier <t>", "not in the registry").
	Left map[string]string `json:"left"`
	// Missing are universe repositories the registry names that no round
	// has read.
	Missing []string `json:"missing"`
}

func (s *Scanner) universe() UniverseDoc {
	d := UniverseDoc{Version: Version, Tiers: []string{"foundation", "shared"}, Repos: []UniverseRepo{}, Left: map[string]string{}, Missing: []string{}}
	tiers := map[string]string{}
	if raw, err := s.kept().Read(keptRepoRegistry); err == nil && raw != nil {
		var k keptRepoRows
		if json.Unmarshal(raw, &k) == nil {
			for _, r := range k.Rows {
				tiers[r.Name] = r.Tier
			}
		}
	}
	for _, repo := range s.repoNames() {
		tier, registered := tiers[repo]
		switch {
		case s.repoClaim(repo) == OutOfScopeDomain:
			d.Left[repo] = "payload (#809)"
			continue
		case !registered:
			d.Left[repo] = "not in the registry"
			continue
		case !UniverseTiers[tier]:
			d.Left[repo] = "tier " + tier
			continue
		}
		raw, err := s.kept().Read(keptUniversePrefix + repo)
		var u UniverseRepo
		if err != nil || raw == nil || json.Unmarshal(raw, &u) != nil {
			d.Missing = append(d.Missing, repo)
			continue
		}
		d.Repos = append(d.Repos, u)
	}
	sort.Slice(d.Repos, func(i, j int) bool { return d.Repos[i].Repo < d.Repos[j].Repo })
	return d
}

// UniverseRoute is GET /api/v1/catalog/universe.
type UniverseRoute struct{ Scanner *Scanner }

func (rt UniverseRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, rt.Scanner.universe())
}

// CoverageCell is one item's coverage of one repository.
type CoverageCell struct {
	Repo   string `json:"repo"`
	Commit string `json:"commit"`
	Should int    `json:"should"`
	Read   int    `json:"read"`
	// Excluded are the files left out, by reason.
	Excluded map[string]int `json:"excluded,omitempty"`
	// Unaccounted is should less read and excluded: files left out with
	// no reason. Complete is Unaccounted 0; Fresh is the cell's commit
	// equal to the universe's.
	Unaccounted int    `json:"unaccounted"`
	Complete    bool   `json:"complete"`
	Fresh       bool   `json:"fresh"`
	Rule        string `json:"rule,omitempty"`
	Note        string `json:"note,omitempty"`
}

// CoverageRow is one checkup item across the universe.
type CoverageRow struct {
	Item     string         `json:"item"`
	Measured bool           `json:"measured"`
	Note     string         `json:"note,omitempty"`
	Cells    []CoverageCell `json:"cells"`
	// Good counts the cells complete and fresh, of len(Cells).
	Good int `json:"good"`
}

// CoverageReading is status.checkup_coverage.
type CoverageReading struct {
	Universe []string      `json:"universe"` // "<repo>@<commit>"
	Rows     []CoverageRow `json:"rows"`
	// Cells and Good count every cell, and the complete and fresh ones.
	Cells int `json:"cells"`
	Good  int `json:"good"`
}

// coverage fills the matrix for the checkups the map runs itself: walls
// and landing (the walls scan's files), homes and claims (every file).
func (s *Scanner) coverage() *CoverageReading {
	u := s.universe()
	if len(u.Repos) == 0 {
		return nil
	}
	r := &CoverageReading{Universe: []string{}, Rows: []CoverageRow{}}
	for _, x := range u.Repos {
		r.Universe = append(r.Universe, x.Repo+"@"+x.Commit)
	}
	cell := func(x UniverseRepo, commit string, read int, excl map[string]int, rule string) CoverageCell {
		c := CoverageCell{Repo: x.Repo, Commit: commit, Should: x.Files, Read: read, Excluded: excl, Rule: rule}
		n := read
		for _, v := range excl {
			n += v
		}
		c.Unaccounted = x.Files - n
		c.Complete = c.Unaccounted == 0
		c.Fresh = commit != "" && commit == x.Commit
		return c
	}
	keptCommit := func(prefix, repo string) string {
		raw, err := s.kept().Read(prefix + repo)
		if err != nil || raw == nil {
			return ""
		}
		var k struct {
			Commit string `json:"commit"`
		}
		_ = json.Unmarshal(raw, &k)
		return k.Commit
	}
	items := []struct {
		item, prefix, rule string
		walls              bool
	}{
		{"walls", keptWallsPrefix, "walls " + itoa(WallsRule), true},
		{"landing", keptWallsPrefix, "landing " + itoa(LandingRule) + " (read with the walls)", true},
		{"homes", keptHomesPrefix, "homes " + itoa(HomesRule), false},
		{"claims", keptClaimsPrefix, "claims " + itoa(ClaimsRule), false},
	}
	for _, it := range items {
		row := CoverageRow{Item: it.item, Measured: true, Cells: []CoverageCell{}}
		for _, x := range u.Repos {
			commit := keptCommit(it.prefix, x.Repo)
			var c CoverageCell
			if commit == "" {
				c = CoverageCell{Repo: x.Repo, Should: x.Files, Unaccounted: x.Files, Note: "no reading kept"}
			} else if it.walls {
				c = cell(x, commit, x.WallsRead, x.WallsExcluded, it.rule)
			} else {
				c = cell(x, commit, x.Files, nil, it.rule)
			}
			if c.Complete && c.Fresh {
				row.Good++
			}
			row.Cells = append(row.Cells, c)
		}
		r.Rows = append(r.Rows, row)
	}
	for _, item := range []string{"residual", "comments"} {
		r.Rows = append(r.Rows, CoverageRow{Item: item, Cells: []CoverageCell{}, Note: "not measured: the legislation domain's scan reports over POST /api/v1/catalog/checkup (not yet served)"})
	}
	for _, row := range r.Rows {
		if row.Measured {
			r.Cells += len(row.Cells)
			r.Good += row.Good
		}
	}
	return r
}
