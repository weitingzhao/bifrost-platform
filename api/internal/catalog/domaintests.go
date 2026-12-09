package catalog

import (
	"fmt"
	"slices"
	"sort"
	"strings"
)

// DomainTest is one test of a domain's cut (S9-S12, S16, S18 and S19 for one
// domain): the only place it is judged; pages show it (m_01M9E5RA3K).
type DomainTest struct {
	// Key: about (says what it is), line (no part two lines both hold), size
	// (the shape's verdict is ok), links (every import is in a contract and
	// down the layers), tables (no SQL on another domain's tables),
	// files (no file another domain owns too).
	Key string `json:"key"`
	// Met is null when not measured.
	Met *bool `json:"met"`
	// NA: nothing to judge (no Go code, no line); in no count.
	NA bool `json:"na"`
	// Gap is what is short; "" when met, unmeasured or na.
	Gap string `json:"gap"`
}

// testDomains sets each domain's tests on c.Domains.
func testDomains(c *Capabilities, st *Status) {
	shapes := map[string]DomainShape{}
	if st != nil && st.Shape != nil && st.Shape.Measured {
		for _, d := range st.Shape.Domains {
			shapes[d.ID] = d
		}
	}
	for i := range c.Domains {
		d := &c.Domains[i]
		shape, sized := shapes[d.ID]
		noCode := sized && shape.Packages == 0

		sitting := 0
		for _, l := range c.Lines {
			if slices.Contains(l.Domains, d.ID) || slices.ContainsFunc(l.Slices, func(s CapSlice) bool { return s.Domain == d.ID }) {
				sitting++
			}
		}
		var shared []string
		for _, l := range c.Lines {
			if _, ok := l.Shared[d.ID]; ok {
				shared = append(shared, l.Seat)
			}
		}
		sort.Strings(shared)

		var out []string
		if st != nil {
			for _, r := range st.References {
				if r.Kind == "import" && r.From == d.ID && (r.Unregistered > 0 || (r.WrongWay && r.ProdImports > 0)) {
					out = append(out, r.To)
				}
			}
		}
		var used []string
		for _, u := range c.TableUses {
			if u.Domain == d.ID {
				how := ""
				if len(u.Writes) > 0 {
					how = ", written"
				}
				used = append(used, fmt.Sprintf("%s (%s%s)", u.Table, u.Owner, how))
			}
		}
		mixed := 0
		if st != nil && st.Claims != nil {
			mixed = st.Claims.MixedBy[d.ID]
		}
		links := st != nil && st.References != nil
		tables := c.TableUses != nil
		d.Tests = []DomainTest{
			domainTest("about", true, strings.TrimSpace(d.About) != "", false, "says nothing of what it is"),
			domainTest("line", len(c.Lines) > 0, len(shared) == 0, len(c.Lines) > 0 && sitting == 0, fmt.Sprintf("%d lines hold the same part: %s", len(shared), strings.Join(shared, ", "))),
			domainTest("size", sized, shape.Verdict == "ok", noCode, "judged "+shape.Verdict),
			domainTest("links", links, len(out) == 0, noCode, "links outside contracts to "+strings.Join(out, ", ")),
			domainTest("tables", tables, len(used) == 0, noCode && len(used) == 0, "uses other domains' tables: "+strings.Join(used, ", ")),
			domainTest("files", st != nil && st.Claims != nil, mixed == 0, false, fmt.Sprintf("%d files another domain owns too", mixed)),
		}
	}
}

func domainTest(key string, measured, met, na bool, gap string) DomainTest {
	t := DomainTest{Key: key, NA: na}
	if na || !measured {
		return t
	}
	t.Met = &met
	if !met {
		t.Gap = gap
	}
	return t
}
