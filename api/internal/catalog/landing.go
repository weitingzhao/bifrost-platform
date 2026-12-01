package catalog

import (
	"encoding/json"
	"log/slog"
	"sort"

	"gopkg.in/yaml.v3"
)

// Where each clause of the laws lands (s-land, LAW-1 ten): every clause
// in force is exempt (needs no landing point) or lands somewhere, by one of
// five kinds: block (a wall whose declaration's law: names the clause),
// do, answer, prompt and measure (a lands: declaration beside the thing).
// A clause neither exempt nor landed is unlanded. The clauses and their
// ids are the law register's (PROD's alone, LAW-1 one), so only PROD
// judges; a declaration naming a law but no clause is listed apart, and a
// clause no register entry has is unmatched. Read where the walls are read
// (the index's class wall). Measures only.

// LandingRule is the version of the measure; LandingRules what each did.
const LandingRule = 2

var LandingRules = []string{
	"1 (11-30): block is a declared wall (anchored or dup) whose law: names the clause by id or alias; do, answer, prompt and measure are lands: declarations; the clauses are the register's with their exempt flags",
	"2 (12-01, the legislation line): a clause is also exempt by a row of the index's class law-exempt whose why is definition; a row with another why, or naming a clause the register has not, exempts nothing and is listed in exempt_refused",
}

// ExemptWhy is the one reason a row of the exemption list may give.
const ExemptWhy = "definition"

const keptLawExempt = "law-exempt"

const keptLawAssign = "law-assign"

// UnassignedDomain is where an unlanded clause no row of the assignment
// list names is counted.
const UnassignedDomain = "unassigned"

// ExemptRow is one row of the exemption list.
type ExemptRow struct {
	Clause string `json:"clause" yaml:"clause"`
	Why    string `json:"why" yaml:"why"`
	Note   string `json:"note,omitempty" yaml:"note"`
	By     string `json:"by,omitempty" yaml:"by"`
	At     string `json:"at,omitempty" yaml:"at"`
}

// keepLawExempt keeps the exemption list when repo holds the index's
// class law-exempt.
func (s *Scanner) keepLawExempt(repo string, t Tree) {
	src, file, ok := s.classSource("law-exempt")
	if !ok || src != repo {
		return
	}
	rows := []ExemptRow{}
	raw, found, err := t.Read(file)
	if err != nil {
		return
	}
	if found {
		var doc struct {
			Exempt []ExemptRow `yaml:"exempt"`
		}
		if err := yaml.Unmarshal(raw, &doc); err != nil {
			slog.Warn("catalog: law exemption list", "err", err)
			return
		}
		if doc.Exempt != nil {
			rows = doc.Exempt
		}
	}
	if out, err := json.Marshal(rows); err == nil {
		_ = s.kept().Write(keptLawExempt, out)
	}
}

// AssignRow is one row of the assignment list: the domain that carries a
// clause out.
type AssignRow struct {
	Clause string `json:"clause" yaml:"clause"`
	To     string `json:"to" yaml:"to"`
	Note   string `json:"note,omitempty" yaml:"note"`
	By     string `json:"by,omitempty" yaml:"by"`
	At     string `json:"at,omitempty" yaml:"at"`
}

// keepLawAssign keeps the assignment list when repo holds the index's class
// law-assign.
func (s *Scanner) keepLawAssign(repo string, t Tree) {
	src, file, ok := s.classSource("law-assign")
	if !ok || src != repo {
		return
	}
	rows := []AssignRow{}
	raw, found, err := t.Read(file)
	if err != nil {
		return
	}
	if found {
		var doc struct {
			Assign []AssignRow `yaml:"assign"`
		}
		if err := yaml.Unmarshal(raw, &doc); err != nil {
			slog.Warn("catalog: law assignment list", "err", err)
			return
		}
		if doc.Assign != nil {
			rows = doc.Assign
		}
	}
	if out, err := json.Marshal(rows); err == nil {
		_ = s.kept().Write(keptLawAssign, out)
	}
}

// LawClause is one clause of the register, as the platform hands it.
type LawClause struct {
	ID      string   `json:"id"`
	Law     string   `json:"law"`
	Aliases []string `json:"aliases,omitempty"`
	Head    string   `json:"head"`
	Exempt  bool     `json:"exempt,omitempty"`
}

// ClauseLanding is one clause's line of the reading.
type ClauseLanding struct {
	ID     string         `json:"id"`
	Head   string         `json:"head"`
	Exempt bool           `json:"exempt,omitempty"`
	Kinds  map[string]int `json:"kinds,omitempty"` // block, do, answer, prompt, measure
	Where  []string       `json:"where,omitempty"` // "<kind> <repo>:<file>:<line>", at most LandingWhere
	// Domains are the domains of every place the clause lands, by the
	// ownership tables, sorted.
	Domains []string `json:"domains,omitempty"`
	// To is the domain the assignment list names for the clause.
	To string `json:"to,omitempty"`
}

// DomainLanding is one domain's share of the clauses: Landed counts the
// clauses landing in a file of the domain (a clause landing in several
// domains counts for each), ByKind those clauses by each kind they land by
// there, Unlanded the unlanded clauses the assignment list gives it.
type DomainLanding struct {
	Landed   int            `json:"landed"`
	Unlanded int            `json:"unlanded"`
	ByKind   map[string]int `json:"by_kind,omitempty"`
}

// LandingWhere is how many places a clause's line names.
const LandingWhere = 5

// LandingReading is status.laws_landing.
type LandingReading struct {
	Rule     int      `json:"rule"`
	Rules    []string `json:"rules"`
	Measured bool     `json:"measured"`
	Note     string   `json:"note,omitempty"`
	// TotalClauses is every clause of the laws in force; Exempt, Landed
	// and Unlanded split it.
	TotalClauses int `json:"total_clauses"`
	Exempt       int `json:"exempt"`
	Landed       int `json:"landed"`
	Unlanded     int `json:"unlanded"`
	// ByKind counts the landed clauses by each kind they land by.
	ByKind map[string]int `json:"by_kind"`
	// LawOnly are declarations naming a law but no clause, "<law> <where>".
	LawOnly []string `json:"law_only"`
	// Unmatched are declarations naming a clause the register has not.
	Unmatched []string `json:"unmatched"`
	// ExemptRefused are rows of the exemption list that exempt nothing,
	// "<clause>: <why it is refused>".
	ExemptRefused []string `json:"exempt_refused"`
	// ByDomain splits Landed and Unlanded by domain (DomainLanding);
	// unlanded clauses no assignment row names are under UnassignedDomain.
	ByDomain map[string]*DomainLanding `json:"by_domain"`
	// AssignRefused are rows of the assignment list naming a clause the
	// register has not, or no domain.
	AssignRefused []string        `json:"assign_refused"`
	List          []ClauseLanding `json:"list"`
}

// landing gathers the kept walls and landings against the register's
// clauses; clauses nil when the register was not read.
func (s *Scanner) landing(clauses []LawClause) *LandingReading {
	r := &LandingReading{Rule: LandingRule, Rules: LandingRules, ByKind: map[string]int{}, LawOnly: []string{}, Unmatched: []string{}, ExemptRefused: []string{}, ByDomain: map[string]*DomainLanding{}, AssignRefused: []string{}, List: []ClauseLanding{}}
	if clauses == nil {
		r.Note = "the clauses are PROD's law register alone (LAW-1 one): this environment does not judge where they land"
		return r
	}
	r.Measured = true
	id := map[string]string{}
	lines := map[string]*ClauseLanding{}
	for _, c := range clauses {
		id[c.ID] = c.ID
		for _, a := range c.Aliases {
			id[a] = c.ID
		}
		l := &ClauseLanding{ID: c.ID, Head: c.Head, Exempt: c.Exempt}
		lines[c.ID] = l
	}
	var rows []ExemptRow
	if raw, err := s.kept().Read(keptLawExempt); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &rows)
	}
	for _, e := range rows {
		cid, ok := id[e.Clause]
		switch {
		case !ok:
			r.ExemptRefused = append(r.ExemptRefused, e.Clause+": not a clause of the register")
		case e.Why != ExemptWhy:
			r.ExemptRefused = append(r.ExemptRefused, e.Clause+": why is "+orNone(e.Why)+", only "+ExemptWhy+" exempts")
		default:
			lines[cid].Exempt = true
		}
	}
	var assign []AssignRow
	if raw, err := s.kept().Read(keptLawAssign); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &assign)
	}
	for _, a := range assign {
		cid, ok := id[a.Clause]
		switch {
		case !ok:
			r.AssignRefused = append(r.AssignRefused, a.Clause+": not a clause of the register")
		case a.To == "":
			r.AssignRefused = append(r.AssignRefused, a.Clause+": names no domain")
		default:
			lines[cid].To = a.To
		}
	}
	// at[clause][domain][kind] counts the places of each clause by domain.
	at := map[string]map[string]map[string]int{}
	note := func(ref, law, kind, repo, file string, line int) {
		where := repo + ":" + file + lineSuffix(line)
		if ref == "" {
			if law != "" {
				r.LawOnly = append(r.LawOnly, law+" "+where)
			}
			return
		}
		cid, ok := id[ref]
		if !ok {
			r.Unmatched = append(r.Unmatched, ref+" "+where)
			return
		}
		l := lines[cid]
		if l.Kinds == nil {
			l.Kinds = map[string]int{}
		}
		l.Kinds[kind]++
		d := s.domainAt(repo, file)
		if d == "" {
			d = "unknown"
		}
		if at[cid] == nil {
			at[cid] = map[string]map[string]int{}
		}
		if at[cid][d] == nil {
			at[cid][d] = map[string]int{}
		}
		at[cid][d][kind]++
		if len(l.Where) < LandingWhere {
			l.Where = append(l.Where, kind+" "+where)
		}
	}
	for _, repo := range s.repoNames() {
		if s.repoClaim(repo) == OutOfScopeDomain {
			continue
		}
		raw, err := s.kept().Read(keptWallsPrefix + repo)
		var k keptWalls
		if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
			continue
		}
		for _, pt := range k.Points {
			if pt.Excluded != "" || pt.D == nil {
				continue
			}
			note(pt.D.Clause, pt.D.Law, "block", repo, pt.File, pt.Line)
		}
		for _, ld := range k.Lands {
			note(ld.Clause, "", ld.Kind, repo, ld.File, ld.Line)
		}
	}
	share := func(d string) *DomainLanding {
		if r.ByDomain[d] == nil {
			r.ByDomain[d] = &DomainLanding{ByKind: map[string]int{}}
		}
		return r.ByDomain[d]
	}
	for _, c := range clauses {
		l := lines[c.ID]
		r.TotalClauses++
		switch {
		case len(l.Kinds) > 0:
			r.Landed++
			for k := range l.Kinds {
				r.ByKind[k]++
			}
			for d, kinds := range at[c.ID] {
				l.Domains = append(l.Domains, d)
				sh := share(d)
				sh.Landed++
				for k := range kinds {
					sh.ByKind[k]++
				}
			}
			sort.Strings(l.Domains)
		case l.Exempt:
			r.Exempt++
		default:
			r.Unlanded++
			d := l.To
			if d == "" {
				d = UnassignedDomain
			}
			share(d).Unlanded++
		}
		r.List = append(r.List, *l)
	}
	sort.Strings(r.LawOnly)
	sort.Strings(r.Unmatched)
	sort.Strings(r.ExemptRefused)
	sort.Strings(r.AssignRefused)
	return r
}
