package catalog

// The blocks inside one domain (m_01M9DZTFRH): the payload stays one domain,
// and a reader still wants to see the applications in it. The ownership
// table's domains[].parts says which repositories and workload rows are
// whose; this counts them. No check reads it.

type domainPartRow struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	Seat         string   `json:"seat"`
	SeatNote     string   `json:"seat_note"`
	Repositories []string `json:"repositories"`
	Workloads    []string `json:"workloads"`
}

// DomainPart is one block of a domain.
type DomainPart struct {
	Domain string `json:"domain"`
	ID     string `json:"id"`
	Name   string `json:"name"`
	// Seat is the seat that holds the block, "" when the table names none.
	Seat string `json:"seat"`
	// SeatNote says why no seat holds it, when that was decided.
	SeatNote     string           `json:"seat_note,omitempty"`
	Repositories []PartRepository `json:"repositories"`
	// Files sums the measured repositories; nil when none is measured.
	Files *int `json:"files"`
	// Inside is whether every repository's files are placed by the map, not
	// the repository counted as one whole.
	Inside bool `json:"inside"`
	// Workloads is the cluster workloads of the block; nil when the
	// cluster's workloads are not read on this platform.
	Workloads *int `json:"workloads"`
}

type PartRepository struct {
	Repo     string `json:"repo"`
	Files    *int   `json:"files"`
	Measured bool   `json:"measured"`
	Inside   bool   `json:"inside"`
}

// domainParts counts each block. keys are the cluster's workloads by domain
// (nil: not read); one that no part's row covers is in a block of id "" at
// the end of its domain, so the counts still add up to the domain's.
func domainParts(domains []contractDomain, inventory []RepoCount, keys map[string][]string) []DomainPart {
	repos := map[string]RepoCount{}
	for _, r := range inventory {
		repos[r.Repo] = r
	}
	out := []DomainPart{}
	for _, d := range domains {
		if len(d.Parts) == 0 {
			continue
		}
		count, rest := map[string]int{}, 0
		rows := map[string]string{}
		for _, p := range d.Parts {
			for _, w := range p.Workloads {
				rows[w] = p.ID
			}
		}
		for _, key := range keys[d.ID] {
			if id := longestPrefix(key, rows); id != "" {
				count[id]++
			} else {
				rest++
			}
		}
		for _, p := range d.Parts {
			part := DomainPart{Domain: d.ID, ID: p.ID, Name: p.Name, Seat: p.Seat, SeatNote: p.SeatNote, Repositories: []PartRepository{}, Inside: true}
			for _, name := range p.Repositories {
				r := PartRepository{Repo: name}
				if c, ok := repos[name]; ok && c.Measured {
					n := c.Total
					r.Files, r.Measured, r.Inside = &n, true, !c.Whole
					if part.Files == nil {
						part.Files = new(int)
					}
					*part.Files += n
				}
				part.Inside = part.Inside && r.Inside
				part.Repositories = append(part.Repositories, r)
			}
			if keys != nil {
				n := count[p.ID]
				part.Workloads = &n
			}
			out = append(out, part)
		}
		if rest > 0 {
			out = append(out, DomainPart{Domain: d.ID, Name: "in no part", Repositories: []PartRepository{}, Workloads: &rest})
		}
	}
	return out
}

// workloadKeysOf is the cluster's workloads by the one domain that owns each;
// nil when they are not read.
func (s *Scanner) workloadKeysOf(in StatusInputs) map[string][]string {
	if in.Health == nil {
		return nil
	}
	health := in.Health()
	if len(health) == 0 {
		return nil // not read yet, not a cluster with nothing in it
	}
	owners, _ := s.lastOwners(ClusterRepo)
	out := map[string][]string{}
	for key := range health {
		if o := OwnerOf(owners, nil, key); o.Perceived && len(o.Domains) == 1 {
			out[o.Domains[0]] = append(out[o.Domains[0]], key)
		}
	}
	return out
}
