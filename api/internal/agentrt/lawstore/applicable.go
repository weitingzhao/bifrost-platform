package lawstore

import (
	"regexp"
	"strings"
)

var applicableDomain = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)

// ValidDomain says whether d has the shape of a domain id (config/domain-ownership.json).
func ValidDomain(d string) bool { return applicableDomain.MatchString(d) }

// lands: LAW-5.4 kind: answer
// ApplicableTo is the laws a seat of domain works under, computed from the
// register and the newest citers index, never written by hand: every DAO,
// CORE and LAW (they bind the whole system), and a ZONE only when a place in
// domain cites it (Domains). Before any citers index is recorded no ZONE is
// known to apply, so none is listed. Order is the register's.
func ApplicableTo(laws []LawView, domain string) []LawView {
	out := []LawView{}
	for _, l := range laws {
		if !strings.HasPrefix(l.Code, "ZONE-") {
			out = append(out, l)
			continue
		}
		for _, d := range l.Domains {
			if d == domain {
				out = append(out, l)
				break
			}
		}
	}
	return out
}
