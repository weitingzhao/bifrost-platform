package catalog

import (
	"fmt"
	"sort"
	"strings"
)

// Shape is each domain's size and cohesion, and the map line's judgement of
// it (owner_said 4be473e9: the map line judges the live structure; asked by
// the SDK map block, m_01M9BK4KC2, so the domain view computes nothing of
// its own). Measured is false when the scan kept no package graph.
type Shape struct {
	Measured bool   `json:"measured"`
	Why      string `json:"why,omitempty"`
	// Packages is the repository's Go packages placed in one domain.
	Packages int `json:"packages"`
	// Rules is how Verdict is judged, in words; whose rule it is: 0-2-catalog.
	Rules   []string      `json:"rules"`
	Domains []DomainShape `json:"domains"`
}

// DomainShape is one domain's size and cohesion.
type DomainShape struct {
	ID string `json:"id"`
	// Packages is its Go packages in the table's repository; PackageShare
	// their share of all placed packages.
	Packages     int     `json:"packages"`
	PackageShare float64 `json:"package_share"`
	// Tables is its shared_storage contract rows; Routes its request_response rows.
	Tables int `json:"tables"`
	Routes int `json:"routes"`
	// Workloads is the cluster workloads the map places in it; nil when the
	// cluster's workloads are not read on this platform.
	Workloads *int `json:"workloads"`
	// LinesOfCode is not measured: the scan keeps packages, not files.
	LinesOfCode *int `json:"lines_of_code"`
	// ImportsIn are production imports from its packages to its own,
	// ImportsOut to another domain above the base, ImportsBase to the base
	// (the base's own count as in). Cohesion is in/(in+out); nil when both
	// are 0.
	ImportsIn   int      `json:"imports_in"`
	ImportsOut  int      `json:"imports_out"`
	ImportsBase int      `json:"imports_base"`
	Cohesion    *float64 `json:"cohesion"`
	// Verdict is ok, big, small or loose (Shape.Rules); Why the numbers it
	// was judged on.
	Verdict string `json:"verdict"`
	Why     string `json:"why"`
	// BySeat groups its packages by the line_slices seat that holds them
	// (the longest slice path or building path over the package); seat ""
	// is what no slice holds: the domain's own core. ByBuilding groups them by
	// building, "" for the packages under none. Both only for a domain with
	// buildings or slices (the chief of staff's ask, m_01M9BPJCZB: how big is
	// the base once the parts other lines hold are taken out).
	BySeat     []ShapePart `json:"by_seat,omitempty"`
	ByBuilding []ShapePart `json:"by_building,omitempty"`
	// Steps is its size's last changes, oldest first (steps.go).
	Steps []Step[DomainSize] `json:"steps"`
}

// ShapePart is one group of a domain's packages. ImportsIn are production
// imports inside the group, ImportsOut to another group of the same domain or
// to another domain above the base; Cohesion is in/(in+out).
type ShapePart struct {
	ID          string   `json:"id"`
	Packages    int      `json:"packages"`
	DomainShare float64  `json:"domain_share"`
	RepoShare   float64  `json:"repo_share"`
	ImportsIn   int      `json:"imports_in"`
	ImportsOut  int      `json:"imports_out"`
	ImportsBase int      `json:"imports_base"`
	Cohesion    *float64 `json:"cohesion"`
}

// Thresholds of the shape verdicts; changing them changes the map line's
// judgement, not a gate (nothing blocks on a verdict).
const (
	shapeBigShare     = 1.0 / 3
	shapeLooseMin     = 10
	shapeLooseBelow   = 0.5
	shapeSmallMaxPkgs = 1
)

// shapeCompositionRoots are domains whose job is to import the others:
// their cohesion is not judged (the server's assembly wires every domain's
// handlers; PROD 12-08 read it 1 in, 19 out).
var shapeCompositionRoots = map[string]string{
	"assembly": "the composition root: it wires every domain's handlers into one server, so its imports leave by design",
}

var shapeRules = []string{
	fmt.Sprintf("big: holds more than %.0f%% of the repository's Go packages", shapeBigShare*100),
	fmt.Sprintf("loose: at least %d production imports leave its packages for itself or another domain above the base, and fewer than %.0f%% of them stay inside (cohesion < %.2f)", shapeLooseMin, shapeLooseBelow*100, shapeLooseBelow),
	fmt.Sprintf("small: %d Go package or fewer and no route, while it does have code; a domain with no package that opens through storage or is held by the Owner is ok", shapeSmallMaxPkgs),
	"a composition root (assembly) is not judged loose",
	"judged by 0-2-catalog (owner_said 4be473e9); a verdict is a finding handed to the domain's line, never a gate",
}

// domainShapes builds Shape from the package graph, the contracts and the
// workloads per domain (nil: not read).
func domainShapes(domains []contractDomain, uses *Uses, workloads map[string]int, slices []CapSlice) *Shape {
	sh := &Shape{Rules: shapeRules, Domains: []DomainShape{}}
	if uses == nil {
		sh.Why = "the scan kept no package graph for the table's repository"
		return sh
	}
	sh.Measured = true
	domainOf := map[string]string{}
	for _, p := range uses.Packages {
		if p.Domain != "" && p.Domain != mixedDomain {
			domainOf[p.Dir] = p.Domain
		}
	}
	sh.Packages = len(domainOf)
	pkgs := map[string]int{}
	in, out, base := map[string]int{}, map[string]int{}, map[string]int{}
	for _, p := range uses.Packages {
		from := domainOf[p.Dir]
		if from == "" {
			continue
		}
		pkgs[from]++
		for _, q := range p.Imports {
			to := domainOf[q]
			switch {
			case to == "" || q == p.Dir:
			case to == from:
				in[from]++
			case to == uses.Base:
				base[from]++
			default:
				out[from]++
			}
		}
	}
	for _, d := range domains {
		s := DomainShape{ID: d.ID, Packages: pkgs[d.ID], Tables: len(d.Contracts.SharedStorage), Routes: len(d.Contracts.RequestResponse),
			ImportsIn: in[d.ID], ImportsOut: out[d.ID], ImportsBase: base[d.ID]}
		if sh.Packages > 0 {
			s.PackageShare = float64(s.Packages) / float64(sh.Packages)
		}
		if workloads != nil {
			n := workloads[d.ID]
			s.Workloads = &n
		}
		if t := s.ImportsIn + s.ImportsOut; t > 0 {
			c := float64(s.ImportsIn) / float64(t)
			s.Cohesion = &c
		}
		s.Verdict, s.Why = shapeVerdict(d, s)
		s.BySeat, s.ByBuilding = shapeParts(d, uses, domainOf, slices, sh.Packages)
		sh.Domains = append(sh.Domains, s)
	}
	sort.SliceStable(sh.Domains, func(i, j int) bool { return sh.Domains[i].Packages > sh.Domains[j].Packages })
	return sh
}

func shapeVerdict(d contractDomain, s DomainShape) (string, string) {
	switch {
	case s.PackageShare > shapeBigShare:
		return "big", fmt.Sprintf("%d Go packages, %.0f%% of the repository's", s.Packages, s.PackageShare*100)
	case shapeCompositionRoots[d.ID] != "":
		return "ok", shapeCompositionRoots[d.ID]
	case s.Cohesion != nil && s.ImportsIn+s.ImportsOut >= shapeLooseMin && *s.Cohesion < shapeLooseBelow:
		return "loose", fmt.Sprintf("%d of %d production imports stay inside (cohesion %.2f)", s.ImportsIn, s.ImportsIn+s.ImportsOut, *s.Cohesion)
	case s.Packages > 0 && s.Packages <= shapeSmallMaxPkgs && s.Routes == 0:
		return "small", fmt.Sprintf("%d Go package and no route", s.Packages)
	case s.Packages == 0 && d.NoSeat != "":
		return "ok", "held by the Owner; no code of its own"
	case s.Packages == 0 && s.Tables > 0:
		return "ok", fmt.Sprintf("no Go package; opens through %d shared_storage rows", s.Tables)
	}
	why := fmt.Sprintf("%d Go packages (%.0f%%)", s.Packages, s.PackageShare*100)
	if s.Cohesion != nil {
		why += fmt.Sprintf(", cohesion %.2f (%d in, %d out)", *s.Cohesion, s.ImportsIn, s.ImportsOut)
	}
	return "ok", why
}

// longestPrefix is the key whose path prefix (a directory, or the path
// itself) is the longest over dir; "" when none.
func longestPrefix(dir string, prefixes map[string]string) string {
	best, key := -1, ""
	for p, k := range prefixes {
		if (dir == p || strings.HasPrefix(dir, p+"/")) && len(p) > best {
			best, key = len(p), k
		}
	}
	return key
}

// shapeParts groups one domain's packages by slice seat and by building.
func shapeParts(d contractDomain, uses *Uses, domainOf map[string]string, slices []CapSlice, repoPkgs int) ([]ShapePart, []ShapePart) {
	building := map[string]string{} // path prefix -> building id
	for _, b := range d.Buildings {
		for _, p := range b.Paths {
			building[p] = b.ID
		}
	}
	seatAt := map[string]string{} // path prefix -> seat
	for _, sl := range slices {
		if sl.Domain != d.ID {
			continue
		}
		for _, p := range sl.Paths {
			seatAt[p] = sl.Seat
		}
		for _, bid := range sl.Buildings {
			for _, b := range d.Buildings {
				if b.ID == bid {
					for _, p := range b.Paths {
						if _, ok := seatAt[p]; !ok {
							seatAt[p] = sl.Seat
						}
					}
				}
			}
		}
	}
	if len(building) == 0 && len(seatAt) == 0 {
		return nil, nil
	}
	group := func(of func(string) string) []ShapePart {
		parts := map[string]*ShapePart{}
		at := map[string]string{}
		total := 0
		for _, p := range uses.Packages {
			if domainOf[p.Dir] != d.ID {
				continue
			}
			g := of(p.Dir)
			at[p.Dir] = g
			if parts[g] == nil {
				parts[g] = &ShapePart{ID: g}
			}
			parts[g].Packages++
			total++
		}
		for _, p := range uses.Packages {
			g, ok := at[p.Dir]
			if !ok {
				continue
			}
			for _, q := range p.Imports {
				to := domainOf[q]
				switch {
				case to == "" || q == p.Dir:
				case to == d.ID && at[q] == g:
					parts[g].ImportsIn++
				case to == d.ID:
					parts[g].ImportsOut++
				case to == uses.Base:
					parts[g].ImportsBase++
				default:
					parts[g].ImportsOut++
				}
			}
		}
		out := []ShapePart{}
		for _, sp := range parts {
			if total > 0 {
				sp.DomainShare = float64(sp.Packages) / float64(total)
			}
			if repoPkgs > 0 {
				sp.RepoShare = float64(sp.Packages) / float64(repoPkgs)
			}
			if t := sp.ImportsIn + sp.ImportsOut; t > 0 {
				c := float64(sp.ImportsIn) / float64(t)
				sp.Cohesion = &c
			}
			out = append(out, *sp)
		}
		sort.Slice(out, func(i, j int) bool {
			if out[i].Packages != out[j].Packages {
				return out[i].Packages > out[j].Packages
			}
			return out[i].ID < out[j].ID
		})
		return out
	}
	bySeat := group(func(dir string) string { return longestPrefix(dir, seatAt) })
	byBuilding := group(func(dir string) string { return longestPrefix(dir, building) })
	return bySeat, byBuilding
}
