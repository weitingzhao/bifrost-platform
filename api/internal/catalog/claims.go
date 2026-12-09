package catalog

import (
	"encoding/json"
	"log/slog"
	"path"
	"sort"
	"strings"
	"time"
)

// How clearly each file of a repository is claimed (LAW-10 one: everything
// belongs to one domain). A file is claimed narrowly by a row of its own
// part; widely by a row that holds the whole repository, its root or a top
// directory of WideFiles files or more, or the front end's root group;
// not at all when no row covers it (the default maintainer holds it). A
// row is weak when its basis is the pool's first review and nothing since
// (WeakBasis); mixed when it names more than one domain; and an id no
// domain of the table has is unknown. Only the repositories in the
// review's scope are read (#809). Measures only.

// ClaimsRule is the version of the measure; ClaimsRules what each did.
const ClaimsRule = 1

var ClaimsRules = []string{
	"1: wide is a row covering WideFiles or more files whose key is the repository's root (\".\"), a top directory, or the front end's root group, or a repository the map claims whole; weak is a row whose basis holds WeakBasis; mixed is a row naming two domains or more; unknown is a domain id the platform's table does not list",
}

// WideFiles is how many files a top-level row covers to count as wide.
const WideFiles = 100

// WeakBasis marks a row written when the pool was first reviewed, not
// claimed by its domain since.
const WeakBasis = "first review of the unperceived pool"

const keptClaimsPrefix = "claims-"

// ClaimRow is one row of a repository's table with the files it covers.
type ClaimRow struct {
	Row     string   `json:"row"`
	Domains []string `json:"domains"`
	Files   int      `json:"files"`
	Wide    bool     `json:"wide,omitempty"`
	Weak    bool     `json:"weak,omitempty"`
}

// RepoClaims is one repository's claims as kept.
type RepoClaims struct {
	Repo   string     `json:"repo"`
	Commit string     `json:"commit"`
	At     time.Time  `json:"at"`
	Files  int        `json:"files"`
	Whole  string     `json:"whole,omitempty"` // the domain the map claims the whole repository for
	Rows   []ClaimRow `json:"rows"`
	// Unrowed counts the files no row covers.
	Unrowed int `json:"unrowed"`
}

// keepClaims counts repo's files by the row that covers them.
func (s *Scanner) keepClaims(repo string, t Tree, table *Table, now time.Time) {
	if s.repoClaim(repo) == OutOfScopeDomain {
		return
	}
	c := RepoClaims{Repo: repo, Commit: t.Commit, At: now.UTC(), Files: len(t.Files), Rows: []ClaimRow{}}
	if table == nil {
		if d := s.repoClaim(repo); d != "" {
			c.Whole = d
			c.Rows = append(c.Rows, ClaimRow{Row: ".", Domains: []string{d}, Files: len(t.Files), Wide: true})
		} else {
			c.Unrowed = len(t.Files)
		}
	} else {
		o := ownersOf(repo, t.Commit, *table, now)
		by := map[string]*ClaimRow{}
		for _, f := range t.Files {
			w := OwnerOf(&o, nil, f)
			if !w.Perceived {
				c.Unrowed++
				continue
			}
			_, key, _ := strings.Cut(w.By, " ")
			r := by[key]
			if r == nil {
				r = &ClaimRow{Row: key, Domains: w.Domains, Weak: strings.Contains(table.Basis[key], WeakBasis)}
				by[key] = r
			}
			r.Files++
		}
		for k, r := range by {
			r.Wide = r.Files >= WideFiles && (k == "." || !strings.Contains(k, "/") || k == table.ConsoleRoot || path.Dir(k) == ".")
			c.Rows = append(c.Rows, *r)
		}
		sort.Slice(c.Rows, func(i, j int) bool { return c.Rows[i].Row < c.Rows[j].Row })
	}
	if out, err := json.Marshal(c); err == nil {
		if err := s.kept().Write(keptClaimsPrefix+repo, out); err != nil {
			slog.Warn("catalog: keep claims", "repo", repo, "err", err)
		}
	}
}

// ClaimsReading is status.claims.
type ClaimsReading struct {
	Rule  int      `json:"rule"`
	Rules []string `json:"rules"`
	// Files is every file read; Narrow, Wide and Unrowed split it.
	Files   int `json:"files"`
	Narrow  int `json:"narrow"`
	Wide    int `json:"wide"`
	Unrowed int `json:"unrowed"`
	// WeakRows and MixedRows count rows, with the files they cover.
	WeakRows   int `json:"weak_rows"`
	WeakFiles  int `json:"weak_files"`
	MixedRows  int `json:"mixed_rows"`
	MixedFiles int `json:"mixed_files"`
	// Unknown counts the files under rows naming an id no domain has, by id.
	Unknown    map[string]int `json:"unknown"`
	Repos      []RepoClaimSum `json:"repos"`
	OutOfScope []string       `json:"out_of_scope"`
	// WideList, WeakList and MixedList name the rows to split or claim,
	// "<repo>:<row> [domains] files", the largest first.
	WideList  []string `json:"wide_list"`
	WeakList  []string `json:"weak_list"`
	MixedList []string `json:"mixed_list"`
	// MixedBy is each domain's files that another domain also owns.
	MixedBy map[string]int `json:"mixed_by"`
}

// RepoClaimSum is one repository's line of the reading.
type RepoClaimSum struct {
	Repo       string `json:"repo"`
	Commit     string `json:"commit"`
	Files      int    `json:"files"`
	Narrow     int    `json:"narrow"`
	Wide       int    `json:"wide"`
	Unrowed    int    `json:"unrowed"`
	WeakRows   int    `json:"weak_rows"`
	MixedRows  int    `json:"mixed_rows"`
	UnknownIDs int    `json:"unknown_files"`
}

// claims gathers the kept claims; domains are the table's (nil before any
// status names them, then no id is judged unknown).
func (s *Scanner) claims(domains []DomainStatus) *ClaimsReading {
	known := map[string]bool{}
	for _, d := range domains {
		known[d.ID] = true
	}
	r := &ClaimsReading{Rule: ClaimsRule, Rules: ClaimsRules, Unknown: map[string]int{}, Repos: []RepoClaimSum{}, OutOfScope: []string{},
		WideList: []string{}, WeakList: []string{}, MixedList: []string{}, MixedBy: map[string]int{}}
	type named struct {
		line  string
		files int
	}
	var wide, weak, mixed []named
	read := false
	for _, repo := range s.repoNames() {
		if s.repoClaim(repo) == OutOfScopeDomain {
			r.OutOfScope = append(r.OutOfScope, repo)
			continue
		}
		raw, err := s.kept().Read(keptClaimsPrefix + repo)
		var c RepoClaims
		if err != nil || raw == nil || json.Unmarshal(raw, &c) != nil {
			continue
		}
		read = true
		sum := RepoClaimSum{Repo: repo, Commit: c.Commit, Files: c.Files, Unrowed: c.Unrowed}
		for _, row := range c.Rows {
			line := named{repo + ":" + row.Row + " [" + strings.Join(row.Domains, ", ") + "] " + itoa(row.Files), row.Files}
			if row.Wide {
				sum.Wide += row.Files
				wide = append(wide, line)
			} else {
				sum.Narrow += row.Files
			}
			if row.Weak {
				sum.WeakRows++
				r.WeakFiles += row.Files
				weak = append(weak, line)
			}
			if len(row.Domains) > 1 {
				sum.MixedRows++
				r.MixedFiles += row.Files
				mixed = append(mixed, line)
				for _, d := range row.Domains {
					r.MixedBy[d] += row.Files
				}
			}
			for _, d := range row.Domains {
				if len(known) > 0 && !known[d] {
					r.Unknown[d] += row.Files
					sum.UnknownIDs += row.Files
				}
			}
		}
		r.Files += sum.Files
		r.Narrow += sum.Narrow
		r.Wide += sum.Wide
		r.Unrowed += sum.Unrowed
		r.WeakRows += sum.WeakRows
		r.MixedRows += sum.MixedRows
		r.Repos = append(r.Repos, sum)
	}
	if !read {
		return nil
	}
	for _, x := range []struct {
		from []named
		to   *[]string
	}{{wide, &r.WideList}, {weak, &r.WeakList}, {mixed, &r.MixedList}} {
		sort.Slice(x.from, func(i, j int) bool {
			if x.from[i].files != x.from[j].files {
				return x.from[i].files > x.from[j].files
			}
			return x.from[i].line < x.from[j].line
		})
		for _, n := range x.from {
			*x.to = append(*x.to, n.line)
		}
	}
	sort.Strings(r.OutOfScope)
	return r
}
