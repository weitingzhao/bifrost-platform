package catalog

import (
	"encoding/json"
	"regexp"
	"slices"
	"sort"
	"strings"
)

// Which domain's code reaches which platform table (S12): the SQL in each Go
// package's own files names agentrt tables; the ownership table's "tables"
// rows say whose each is. A domain that reads another's table in SQL goes
// round its contract (LAW-10). Only SQL written out in the code is seen: a
// table name built at run time is not.

var (
	sqlWriteRE = regexp.MustCompile(`(?i)\b(?:insert\s+into|update|delete\s+from)\s+(?:only\s+)?agentrt\.([a-z_0-9]+)`)
	sqlReadRE  = regexp.MustCompile(`(?i)\b(?:from|join)\s+(?:only\s+)?agentrt\.([a-z_0-9]+)`)
	sqlDelRE   = regexp.MustCompile(`(?i)\bdelete\s+from\s+(?:only\s+)?agentrt\.[a-z_0-9]+`)
)

// SQLTables is the agentrt tables one Go file's SQL reads and writes, sorted,
// each once; whole-line comments are not read.
func SQLTables(src []byte) (reads, writes []string) {
	var b strings.Builder
	for _, line := range strings.Split(string(src), "\n") {
		if !strings.HasPrefix(strings.TrimSpace(line), "//") {
			b.WriteString(line)
			b.WriteByte('\n')
		}
	}
	names := func(re *regexp.Regexp, s string) []string {
		var out []string
		for _, m := range re.FindAllStringSubmatch(s, -1) {
			out = append(out, strings.ToLower(m[1]))
		}
		slices.Sort(out)
		return slices.Compact(out)
	}
	return names(sqlReadRE, sqlDelRE.ReplaceAllString(b.String(), "")), names(sqlWriteRE, b.String())
}

// CapTableUse is one domain's SQL on a table another domain owns: the
// packages that read it and those that write it.
type CapTableUse struct {
	Domain string   `json:"domain"`
	Table  string   `json:"table"`
	Owner  string   `json:"owner"`
	Reads  []string `json:"reads"`
	Writes []string `json:"writes"`
}

// openReads is the tables a domain's shared_storage contract opens to
// others' SQL, each with the domains saying so: a row naming the whole table
// with a versioned read shape (agentrt.event's eventlog.ReadShape).
func openReads(ds []capDomain) map[string][]string {
	out := map[string][]string{}
	for _, d := range ds {
		for _, s := range d.Contracts.SharedStorage {
			if s.ReadShapeVersion > 0 {
				out[s.Table] = append(out[s.Table], d.ID)
			}
		}
	}
	return out
}

// tableUses is every domain's SQL on another domain's table, and how many
// (domain, table) pairs were looked at. A package only tests import (a test
// kit) is not production code and is left out; a table with no row is the
// codeguard's matter, not this one's; nor is a read of a table its own domain
// opens by contract (openReads), while a write still counts. ok is false when no package's SQL was
// read or the table has no rows.
func tableUses(u *Uses, rows json.RawMessage, open map[string][]string) (out []CapTableUse, pairs int, ok bool) {
	var owners map[string]struct {
		Domains []string `json:"domains"`
	}
	if u == nil || json.Unmarshal(rows, &owners) != nil || len(owners) == 0 {
		return nil, 0, false
	}
	prod, test := map[string]bool{}, map[string]bool{}
	for _, p := range u.Packages {
		for _, q := range p.Imports {
			prod[q] = true
		}
		for _, q := range p.TestImports {
			if q != p.Dir {
				test[q] = true
			}
		}
	}
	type key struct{ domain, table string }
	by := map[key]*CapTableUse{}
	for _, p := range u.Packages {
		if p.Domain == "" || p.Domain == mixedDomain || (test[p.Dir] && !prod[p.Dir]) {
			continue
		}
		at := func(table string) *CapTableUse {
			row, has := owners["agentrt/"+table]
			if !has {
				return nil
			}
			k := key{p.Domain, table}
			if by[k] == nil {
				by[k] = &CapTableUse{Domain: p.Domain, Table: "agentrt." + table, Owner: strings.Join(row.Domains, ", "), Reads: []string{}, Writes: []string{}}
			}
			return by[k]
		}
		for _, t := range p.TableReads {
			if r := at(t); r != nil && !slices.ContainsFunc(open["agentrt."+t], func(d string) bool {
				return slices.Contains(owners["agentrt/"+t].Domains, d)
			}) {
				r.Reads = append(r.Reads, p.Dir)
			}
		}
		for _, t := range p.TableWrites {
			if r := at(t); r != nil {
				r.Writes = append(r.Writes, p.Dir)
			}
		}
	}
	out = []CapTableUse{}
	for k, r := range by {
		if slices.Contains(owners["agentrt/"+k.table].Domains, k.domain) || len(r.Reads)+len(r.Writes) == 0 {
			continue
		}
		sort.Strings(r.Reads)
		sort.Strings(r.Writes)
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Table != out[j].Table {
			return out[i].Table < out[j].Table
		}
		return out[i].Domain < out[j].Domain
	})
	// no SQL at all is a scan that did not read the files, not a clean tree
	return out, len(by), len(by) > 0
}
