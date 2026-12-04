package catalog

import (
	"context"
	"sort"
	"strings"
)

// The server's way around the domains' entries (TD-604):
// the production imports of the server package (internal/server) that are
// neither the base domain's, the server's own domain's, nor a domain's entry
// package (*/assembly), by the imported package's domain. Rule 2 leaves out
// the server's own domain: an import inside it crosses into no other domain. The end is 0. Kept in the day's point;
// reported only, no check reads it.

// ServerBypassRule is the rule the count is taken by.
const ServerBypassRule = 2

// serverPackageSuffix names the server package by its directory's end.
const serverPackageSuffix = "/internal/server"

// DailyServerBypass is one day's count. ByDomain is by the imported
// package's domain ("mixed" and "unknown" as the table reads them); Pairs
// names each import, "<imported package>", sorted.
type DailyServerBypass struct {
	Rule     int            `json:"rule"`
	Package  string         `json:"package"`
	Total    int            `json:"total"`
	ByDomain map[string]int `json:"by_domain"`
	Pairs    []string       `json:"pairs"`
}

// serverBypass counts u's server package; nil when u holds none.
func serverBypass(u Uses) *DailyServerBypass {
	var server *GoPackage
	domainOf := map[string]string{}
	for i, p := range u.Packages {
		domainOf[p.Dir] = p.Domain
		if strings.HasSuffix("/"+p.Dir, serverPackageSuffix) {
			server = &u.Packages[i]
		}
	}
	if server == nil {
		return nil
	}
	b := &DailyServerBypass{Rule: ServerBypassRule, Package: server.Dir, ByDomain: map[string]int{}, Pairs: []string{}}
	seen := map[string]bool{}
	for _, q := range server.Imports {
		if seen[q] || q == server.Dir || strings.HasSuffix(q, "/assembly") {
			continue
		}
		seen[q] = true
		d := domainOf[q]
		if d == "" {
			d = "unknown"
		}
		if d == u.Base || d == server.Domain {
			continue
		}
		b.Total++
		b.ByDomain[d]++
		b.Pairs = append(b.Pairs, q)
	}
	sort.Strings(b.Pairs)
	return b
}

// dailyServerBypass reads this round's uses of the table's repository.
func (s *Scanner) dailyServerBypass(ctx context.Context, in StatusInputs) *DailyServerBypass {
	if in.Uses == nil {
		return nil
	}
	k, ok := s.keptSections()
	if !ok {
		return nil
	}
	u, measured, err := in.Uses(ctx, k.Repo)
	if !measured || err != nil {
		return nil
	}
	return serverBypass(u)
}
