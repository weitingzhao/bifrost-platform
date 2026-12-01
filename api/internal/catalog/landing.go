package catalog

import (
	"encoding/json"
	"sort"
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
const LandingRule = 1

var LandingRules = []string{
	"1 (11-30): block is a declared wall (anchored or dup) whose law: names the clause by id or alias; do, answer, prompt and measure are lands: declarations; the clauses are the register's with their exempt flags",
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
	Unmatched []string        `json:"unmatched"`
	List      []ClauseLanding `json:"list"`
}

// landing gathers the kept walls and landings against the register's
// clauses; clauses nil when the register was not read.
func (s *Scanner) landing(clauses []LawClause) *LandingReading {
	r := &LandingReading{Rule: LandingRule, Rules: LandingRules, ByKind: map[string]int{}, LawOnly: []string{}, Unmatched: []string{}, List: []ClauseLanding{}}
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
	note := func(ref, law, kind, where string) {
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
			note(pt.D.Clause, pt.D.Law, "block", repo+":"+pt.File+lineSuffix(pt.Line))
		}
		for _, ld := range k.Lands {
			note(ld.Clause, "", ld.Kind, repo+":"+ld.File+lineSuffix(ld.Line))
		}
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
		case l.Exempt:
			r.Exempt++
		default:
			r.Unlanded++
		}
		r.List = append(r.List, *l)
	}
	sort.Strings(r.LawOnly)
	sort.Strings(r.Unmatched)
	return r
}
