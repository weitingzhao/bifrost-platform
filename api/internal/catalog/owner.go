package catalog

import (
	"encoding/json"
	"fmt"
	"net/http"
	"path"
	"slices"
	"sort"
	"strings"
	"time"
)

// IndexPath is the map's table of contents: every class of thing and its one
// source (read from the platform's own repository).
const IndexPath = "config/catalog-index.json"

// Owners is what the scan keeps of one repository's tables so that "who owns
// X" is answered without reading Gitea: each row's and group's domains.
type Owners struct {
	Repo      string              `json:"repo"`
	Commit    string              `json:"commit"`
	ScannedAt time.Time           `json:"scanned_at"`
	HasTable  bool                `json:"has_table"`
	GoRoots   []string            `json:"go_roots"`
	Console   string              `json:"console"`
	Packages  map[string][]string `json:"packages"`
	Groups    map[string][]string `json:"groups"`
	Paths     map[string][]string `json:"paths,omitempty"`
}

func ownersOf(repo, commit string, t Table, now time.Time) Owners {
	o := Owners{Repo: repo, Commit: commit, ScannedAt: now, HasTable: true, GoRoots: t.GoRoots, Console: t.Console,
		Packages: map[string][]string{}, Groups: map[string][]string{}}
	for p := range t.Packages {
		o.Packages[p] = t.Domains[p]
	}
	for _, g := range t.Groups {
		o.Groups[g] = t.Domains[g]
	}
	if len(t.Paths) > 0 {
		o.Paths = map[string][]string{}
		for _, p := range t.Paths {
			o.Paths[p] = t.Domains[p]
		}
	}
	return o
}

// Owner is the answer of GET /api/v1/catalog/owner.
type Owner struct {
	Version int    `json:"version"`
	Repo    string `json:"repo"`
	Path    string `json:"path"`
	Commit  string `json:"commit"`
	// Perceived is true when a row or a group covers the path. Domains are
	// the domains it names (more than one: a shared row, counted debt); By
	// says which row or group ("package api/internal/x", "group console/src/y").
	Perceived bool     `json:"perceived"`
	Domains   []string `json:"domains"`
	By        string   `json:"by"`
	// Entry is the pool entry the path falls in when nothing covers it.
	Entry *Entry `json:"entry,omitempty"`
	// Nearest and Claim answer "I am adding this, where does it go" (LAW-10,
	// 2026-11-22: the map is the counter to register at): for a path no row
	// covers, the nearest covered directory above it and the row to put in
	// the same commit to claim it. The map writes nothing: the row in git
	// is the registration (LAW-10, one source).
	Nearest *Owner `json:"nearest,omitempty"`
	Claim   *Claim `json:"claim,omitempty"`
	// Lines are the seats whose line_slices row (buildings, paths) covers
	// the path inside one of Domains, the most specific row; empty when none
	// does (the domain's seats hold it whole). Only the table that writes
	// line_slices (the platform's) answers it.
	Lines []string `json:"lines,omitempty"`
	Note  string   `json:"note"`
}

// Claim is the row that claims a path: the file and section to put it in,
// the key, and the row itself, ready to paste.
type Claim struct {
	File    string          `json:"file"`
	Section string          `json:"section"`
	Key     string          `json:"key"`
	Row     json.RawMessage `json:"row"`
	Say     string          `json:"say"`
	// Ask are the owner seats of the claim's domain, as the roster names
	// them: whom to write to (roster:<seat>) when the claim is not yours to
	// make. Empty when no domain is known or no owner seat sits it.
	Ask []string `json:"ask"`
}

// claimFor is the row claiming p for domain ("" leaves the domain to fill;
// the nearest owner's single domain is the default).
func claimFor(o *Owners, p, domain string, nearest *Owner) *Claim {
	if domain == "" && nearest != nil && len(nearest.Domains) == 1 {
		domain = nearest.Domains[0]
	}
	file, section, key := OwnershipPath, "paths", p
	top, _, _ := strings.Cut(p, "/")
	switch {
	case o.Console != "" && top == o.Console:
		file, section = ConsolePath, "frontend.groups"
	default:
		for _, r := range o.GoRoots {
			if r == top && strings.HasSuffix(p, ".go") {
				key = path.Dir(p)
				section = "packages"
			} else if r == top && !strings.Contains(path.Base(p), ".") {
				section = "packages"
			}
		}
	}
	d := domain
	if d == "" {
		d = "{domain}"
	}
	row, _ := json.Marshal(map[string]any{"domains": []string{d}, "status": "assigned", "basis": "{date} {seat}: what it is and why it is this domain's"})
	say := key + " has no owner. "
	if nearest != nil {
		say += "The nearest owned directory above it is " + nearest.Path + " (" + strings.Join(nearest.Domains, ", ") + "). "
	} else {
		say += "No directory above it has an owner. "
	}
	say += "To claim it, put this row in " + file + " under " + section + " in the same commit."
	return &Claim{File: file, Section: section, Key: key, Row: row, Say: say}
}

// OwnerOf answers who owns p from what the scan kept (pool may be nil).
func OwnerOf(o *Owners, pool *Pool, p string) Owner {
	p = strings.Trim(path.Clean("/"+p), "/")
	out := Owner{Version: Version, Path: p, Domains: []string{}}
	if o == nil {
		out.Note = "not scanned yet"
		return out
	}
	out.Repo, out.Commit = o.Repo, o.Commit
	if o.HasTable {
		top, _, _ := strings.Cut(p, "/")
		if o.Console != "" && top == o.Console {
			best := ""
			for g := range o.Groups {
				if (p == g || strings.HasPrefix(p, g+"/")) && len(g) > len(best) {
					best = g
				}
			}
			if best != "" {
				return covered(out, o.Groups[best], "group "+best)
			}
		}
		for _, r := range o.GoRoots {
			if r != top {
				continue
			}
			for dir := p; strings.Contains(dir, "/"); dir = path.Dir(dir) {
				if d, ok := o.Packages[dir]; ok {
					return covered(out, d, "package "+dir)
				}
			}
		}
	}
	if o.HasTable {
		paths := make([]string, 0, len(o.Paths))
		for k := range o.Paths {
			paths = append(paths, k)
		}
		sortLongestFirst(paths)
		inPool := false
		if pool != nil {
			for _, e := range pool.Entries {
				if e.Kind == "go-package" && (p == e.Path || strings.HasPrefix(p, e.Path+"/")) {
					inPool = true
				}
			}
		}
		if row := PathRow(paths, p); row != "" && !inPool {
			return covered(out, o.Paths[row], "path "+row)
		}
	}
	if pool != nil {
		for i := range pool.Entries {
			e := pool.Entries[i]
			atRoot := e.Kind == "root" && !strings.Contains(p, "/")
			if atRoot || e.Kind == "repository" || p == e.Path || strings.HasPrefix(p, e.Path+"/") {
				out.Entry = &e
				break
			}
		}
	}
	out.Note = "cannot be perceived: no row or group covers it"
	return out
}

func covered(out Owner, domains []string, by string) Owner {
	out.Perceived, out.By = true, by
	if domains != nil {
		out.Domains = domains
	}
	if len(domains) > 1 {
		out.Note = fmt.Sprintf("shared by %d domains: counted debt (only one owner is the rule)", len(domains))
	}
	return out
}

// Class is one line of the index.
type Class struct {
	Class   string   `json:"class"`
	What    string   `json:"what"`
	Sources []string `json:"sources"`
	Reader  string   `json:"reader,omitempty"`
	// Live is a list the reader reads from the running system each round
	// (the Gitea organization's repositories, the cluster's workloads) when
	// the class has no file of its own; it counts as a source.
	Live string   `json:"live,omitempty"`
	Also []string `json:"also,omitempty"`
	Note string   `json:"note,omitempty"`
	// Check says how the map knows this class (2026-11-20, perceive first):
	// "scanned" the machine reconciles it against the real system each round;
	// "registry" there is only the registration, nothing compares it with
	// what is there, so the map cannot see what is missing from it; "unseen"
	// the map does not read it at all yet; "out-of-scope" a decision in
	// force leaves the class out of the review (Ruling names it).
	Check string `json:"check"`
	// Ruling is the decision an out-of-scope class rests on ("#809").
	Ruling string `json:"ruling,omitempty"`
}

// The values of Class.Check.
const (
	CheckScanned  = "scanned"
	CheckRegistry = "registry"
	CheckUnseen   = "unseen"
	// CheckOutOfScope counts apart from the others and is shown as such; a
	// class whose Ruling is not in OutOfScopeRulings counts as unseen.
	CheckOutOfScope = "out-of-scope"
)

// OutOfScopeRulings are the decisions in force that leave classes out of the
// review. Removing one when a later decision replaces it brings its classes
// back to unseen.
var OutOfScopeRulings = map[string]bool{"#809": true}

// Index is IndexPath, and what the scan found about it.
type Index struct {
	Version int     `json:"version"`
	Commit  string  `json:"commit"`
	Classes []Class `json:"classes"`
	// Domain is each class's domain: its reader's row in the ownership table
	// ("" with no reader or no row).
	Domain map[string][]string `json:"domain"`
	// Missing are sources the index names that the commit does not have
	// ("<repository>:<path>" sources are in another repository and are not
	// checked here).
	Missing []string `json:"missing"`
	// Measured counts classes with a source; Unmeasured those with none;
	// Duplicated those with a second place that says the same class.
	Measured   int `json:"measured"`
	Unmeasured int `json:"unmeasured"`
	Duplicated int `json:"duplicated"`
	// Scanned, RegistryOnly, Unseen and OutOfScope count the classes by
	// Check.
	Scanned      int `json:"scanned"`
	RegistryOnly int `json:"registry_only"`
	Unseen       int `json:"unseen"`
	OutOfScope   int `json:"out_of_scope"`
}

// ParseIndex reads IndexPath and checks it against the tree: every class
// once, every in-repository source present.
func ParseIndex(raw []byte, commit string, has func(string) bool, t Table) (Index, error) {
	var ix Index
	if err := json.Unmarshal(raw, &ix); err != nil {
		return ix, fmt.Errorf("%s does not parse: %w", IndexPath, err)
	}
	ix.Commit, ix.Domain, ix.Missing = commit, map[string][]string{}, []string{}
	seen := map[string]bool{}
	for _, c := range ix.Classes {
		if c.Class == "" || seen[c.Class] {
			return ix, fmt.Errorf("%s: class %q is empty or named twice", IndexPath, c.Class)
		}
		seen[c.Class] = true
		for _, s := range c.Sources {
			if has != nil && !strings.Contains(s, ":") && !has(strings.TrimSuffix(s, "/")) {
				ix.Missing = append(ix.Missing, s)
			}
		}
		if c.Reader != "" {
			ix.Domain[c.Class] = t.Domains[c.Reader]
		}
		if len(c.Sources) == 0 && c.Live == "" {
			ix.Unmeasured++
		} else {
			ix.Measured++
		}
		if len(c.Also) > 0 {
			ix.Duplicated++
		}
		switch c.Check {
		case CheckScanned:
			ix.Scanned++
		case CheckRegistry:
			ix.RegistryOnly++
		case CheckUnseen:
			ix.Unseen++
		case CheckOutOfScope:
			if c.Ruling == "" {
				return ix, fmt.Errorf("%s: class %q is %q with no ruling: name the decision it rests on", IndexPath, c.Class, CheckOutOfScope)
			}
			if OutOfScopeRulings[c.Ruling] {
				ix.OutOfScope++
			} else {
				ix.Unseen++
			}
		default:
			return ix, fmt.Errorf("%s: class %q has check %q; a check is %q, %q, %q or %q", IndexPath, c.Class, c.Check, CheckScanned, CheckRegistry, CheckUnseen, CheckOutOfScope)
		}
	}
	return ix, nil
}

// OwnerRoute is GET /catalog/owner?repo=…&path=…, from what the scan kept.
type OwnerRoute struct{ Scanner *Scanner }

func (rt OwnerRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	repo := strings.TrimSpace(r.URL.Query().Get("repo"))
	p := r.URL.Query().Get("path")
	if !repoName.MatchString(repo) || strings.HasSuffix(repo, ".git") || strings.TrimSpace(p) == "" || len(p) > 1024 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "repo is a repository name and path a path in it"})
		return
	}
	o, err := rt.Scanner.lastOwners(repo)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	pool, _ := rt.Scanner.Last(repo)
	out := OwnerOf(o, pool, p)
	if out.Perceived {
		out.Lines = rt.Scanner.sliceLines(repo, out.Path, out.Domains)
	}
	if !out.Perceived && o != nil && o.HasTable {
		for dir := path.Dir(out.Path); dir != "." && dir != "/"; dir = path.Dir(dir) {
			if up := OwnerOf(o, nil, dir); up.Perceived {
				out.Nearest = &up
				break
			}
		}
		out.Claim = claimFor(o, out.Path, strings.TrimSpace(r.URL.Query().Get("domain")), out.Nearest)
		out.Claim.Ask = ownerSeats(rt.Scanner.Seats(), out.Claim.Row)
		if len(out.Claim.Ask) > 0 {
			out.Claim.Say += " The domain's owner seat: " + strings.Join(out.Claim.Ask, ", ") + " (send_message to roster:<seat>) if the claim is theirs to make."
		}
	}
	writeJSON(w, http.StatusOK, out)
}

// IndexRoute is GET /catalog/index: the index as the last scan of the
// platform's repository read it. It is what an agent new to the system reads
// first: which kinds of things exist and the one source of each.
//
// lands: LAW-10.5 kind: answer
type IndexRoute struct{ Scanner *Scanner }

func (rt IndexRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	raw, err := rt.Scanner.kept().Read(keptIndex)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if raw == nil {
		writeJSON(w, http.StatusOK, map[string]any{"version": Version, "note": "not scanned yet", "classes": []Class{}})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(raw)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// OwnerLookup is the owner read of one repository for a reader in the same
// process: the kept tables are read once and each path is answered as
// GET /catalog/owner answers it (domains, perceived, by, entry; without the
// nearest owner and the claim, which only the route computes). A repository
// not scanned yet answers every path with the note "not scanned yet".
func (s *Scanner) OwnerLookup(repo string) (func(path string) Owner, error) {
	o, err := s.lastOwners(repo)
	if err != nil {
		return nil, err
	}
	pool, _ := s.Last(repo)
	return func(p string) Owner { return OwnerOf(o, pool, p) }, nil
}

// OwnerOf is one path's owner by the map, as OwnerLookup answers it. For
// many paths of one repository, take OwnerLookup once.
func (s *Scanner) OwnerOf(repo, p string) (Owner, error) {
	f, err := s.OwnerLookup(repo)
	if err != nil {
		return Owner{}, err
	}
	return f(p), nil
}

// ownerSeats are the seats sitting the domain a claim row names: owner
// seats not ended whose domain or also-domains hold it.
func ownerSeats(doc SeatsDoc, row json.RawMessage) []string {
	var r struct {
		Domains []string `json:"domains"`
	}
	out := []string{}
	if json.Unmarshal(row, &r) != nil || len(r.Domains) != 1 {
		return out
	}
	d := r.Domains[0]
	for _, st := range doc.Seats {
		if st.Kind == "owner" && st.Ended == "" && (st.Domain == d || slices.Contains(st.AlsoDomains, d)) {
			out = append(out, st.Seat)
		}
	}
	return out
}

// sliceLines: the seats whose line_slices row covers p (a path of repo) in
// one of domains by its buildings and paths, the longest prefix; ties go to
// each. Route-only rows name no files and match nothing here.
func (s *Scanner) sliceLines(repo, p string, domains []string) []string {
	k, ok := s.keptSections()
	if !ok || k.Repo != repo || len(k.LineSlices) == 0 {
		return nil
	}
	var rows []CapSlice
	var ds []capDomain
	if json.Unmarshal(k.LineSlices, &rows) != nil || json.Unmarshal(k.Domains, &ds) != nil {
		return nil
	}
	var best []string
	bestLen := 0
	for _, row := range rows {
		if !slices.Contains(domains, row.Domain) {
			continue
		}
		prefixes := append([]string{}, row.Paths...)
		for _, d := range ds {
			if d.ID != row.Domain {
				continue
			}
			for _, b := range d.Buildings {
				if slices.Contains(row.Buildings, b.ID) {
					prefixes = append(prefixes, b.Paths...)
				}
			}
		}
		for _, pre := range prefixes {
			switch n := len(pre); {
			case !underPrefix(p, pre) || n < bestLen:
			case n > bestLen:
				best, bestLen = []string{row.Seat}, n
			case !slices.Contains(best, row.Seat):
				best = append(best, row.Seat)
			}
		}
	}
	sort.Strings(best)
	return best
}
