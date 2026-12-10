package catalog

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"sort"
	"strings"
	"time"
)

// A seat's card, computed from the map: who sits it (the roster), what its
// domains own in every scanned repository, the cluster and the platform
// database, what they open (their contracts), and the domains that are not
// its own. Nothing on it is written by hand: change the ownership table or
// the roster and the next round's card follows. Read-only; answered from
// what the scan kept, never Gitea on a request.

// SeatCard is GET /catalog/seat?id=<seat> or ?thread=<thread>.
type SeatCard struct {
	Version int  `json:"version"`
	Seat    Seat `json:"seat"`
	// AsOf is when the card was computed and Hash a digest of the rest of
	// it: the same hash is the same card.
	AsOf time.Time `json:"as_of"`
	Hash string    `json:"hash"`
	// Roster is where the roster was read, Table where the ownership table
	// was: a card whose commits moved since it was read is old.
	Roster ReadFrom `json:"roster"`
	Table  ReadFrom `json:"table"`
	// Domains are the seat's domain then the others it sits, each as
	// GET /catalog/domain answers it.
	Domains []Domain `json:"domains"`
	// Elsewhere are the rows naming the seat's domains in the other scanned
	// repositories, by repository then domain.
	Elsewhere map[string]map[string][]Row `json:"elsewhere"`
	// Neighbors are the uses between the seat's domains and the others,
	// who to whom (imports and events, as status.references counts them):
	// who uses its openings and whose it uses.
	Neighbors []Reference `json:"neighbors"`
	// NotMine are the table's other domains: their names, and their rows in
	// the repositories where the seat's domains have rows (what is not the
	// seat's there); GET /catalog/owner says who owns one path.
	NotMine map[string]NotMine `json:"not_mine"`
	// Card is the seat's identity card beside the roster (cards/<seat>.yaml)
	// as written, when there is one.
	Card any `json:"card,omitempty"`
	// Page is the seat's own page on Ops (the lobby at its domain, else its
	// Board); NoPage says no domain of the lobby names the seat yet.
	Page   string `json:"page,omitempty"`
	NoPage bool   `json:"no_page,omitempty"`
	Note   string `json:"note,omitempty"`
}

// NotMine is another domain as a seat's card shows it.
type NotMine struct {
	Name  string              `json:"name,omitempty"`
	Paths map[string][]string `json:"paths,omitempty"`
}

// ReadFrom is where a kept document was read.
type ReadFrom struct {
	Repo   string    `json:"repo,omitempty"`
	Commit string    `json:"commit,omitempty"`
	Path   string    `json:"path,omitempty"`
	At     time.Time `json:"at,omitempty"`
}

// SeatRoute is GET /catalog/seat.
type SeatRoute struct{ Scanner *Scanner }

func (rt SeatRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	th := strings.TrimSpace(r.URL.Query().Get("thread"))
	if (id == "") == (th == "") || len(id) > 64 || len(th) > 128 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "give one of id (a seat id, as GET /catalog/seats lists them) or thread (thread:local_..., local_..., or another harness's session as the roster writes it)"})
		return
	}
	c, ok := rt.Scanner.SeatCardOf(id, th)
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "no seat in the kept roster for " + id + th})
		return
	}
	writeJSON(w, http.StatusOK, c)
}

// SeatCardOf is one seat's card, by seat id or by the thread sitting it. A
// thread that sits a seat itself wins over one that only receives a seat's
// mail as its liaison.
func (s *Scanner) SeatCardOf(id, thread string) (SeatCard, bool) {
	doc := s.seatsDoc()
	want := strings.TrimPrefix(thread, "thread:")
	var seat, liaison *Seat
	for i := range doc.Seats {
		x := &doc.Seats[i]
		if id != "" {
			if x.Seat == id {
				seat = x
				break
			}
			continue
		}
		if want == "" || strings.TrimPrefix(x.Thread, "thread:") != want {
			continue
		}
		if x.Via == "" {
			seat = x
			break
		}
		if liaison == nil {
			liaison = x
		}
	}
	if seat == nil {
		seat = liaison
	}
	if seat == nil {
		return SeatCard{}, false
	}
	c := SeatCard{Version: Version, Seat: *seat, Domains: []Domain{}, Elsewhere: map[string]map[string][]Row{}, NotMine: map[string]NotMine{}, Neighbors: []Reference{},
		Roster: ReadFrom{Repo: doc.Repo, Commit: doc.Commit, Path: doc.Path, At: doc.At}}
	if card, ok := doc.Cards[seat.Seat+".yaml"]; ok {
		c.Card = card
	}
	if k, ok := s.UIBlocks(); ok && len(k.Domains) > 0 {
		page, found := k.PageOf(seat.Seat, seat.WorksFor, seat.InvitedBy)
		c.Page, c.NoPage = page, !found
	}
	mine := map[string]bool{}
	var ids []string
	if seat.Domain != "" {
		ids = append(ids, seat.Domain)
	}
	ids = append(ids, seat.AlsoDomains...)
	for _, d := range ids {
		if mine[d] {
			continue
		}
		mine[d] = true
		if page, ok := s.DomainOf(d); ok {
			c.Domains = append(c.Domains, page)
			if c.Table.Commit == "" {
				c.Table = ReadFrom{Repo: page.Repo, Commit: page.Commit}
			}
		}
	}
	for d, name := range doc.Domains {
		if !mine[d] {
			c.NotMine[d] = NotMine{Name: name}
		}
	}
	if len(mine) == 0 {
		c.Note = "the seat sits no domain (a temporary seat's bounds are the brief of the seat that invited it)"
		return c.sealed(s.now()), true
	}
	if raw, err := s.kept().Read(keptStatus); err == nil && raw != nil {
		var st struct {
			References []Reference `json:"references"`
		}
		if json.Unmarshal(raw, &st) == nil {
			for _, r := range st.References {
				if mine[r.From] != mine[r.To] {
					c.Neighbors = append(c.Neighbors, r)
				}
			}
		}
	}
	for _, repo := range s.scannedRepos() {
		o, _ := s.lastOwners(repo)
		if o == nil {
			continue
		}
		s.notMineIn(repo, o, mine, c.NotMine)
		if repo == c.Table.Repo {
			continue
		}
		for d := range mine {
			var rows []Row
			for _, m := range []map[string][]string{o.Packages, o.Groups, o.Paths} {
				rows = append(rows, rowsOf(d, m)...)
			}
			if len(rows) == 0 {
				continue
			}
			sort.Slice(rows, func(i, j int) bool { return rows[i].Path < rows[j].Path })
			if c.Elsewhere[repo] == nil {
				c.Elsewhere[repo] = map[string][]Row{}
			}
			c.Elsewhere[repo][d] = rows
		}
	}
	return c.sealed(s.now()), true
}

// notMineIn adds to not the rows of other domains in repo when one of mine
// has a row there.
func (s *Scanner) notMineIn(repo string, o *Owners, mine map[string]bool, not map[string]NotMine) {
	has := false
	for _, m := range []map[string][]string{o.Packages, o.Groups, o.Paths} {
		for _, ds := range m {
			for _, d := range ds {
				has = has || mine[d]
			}
		}
	}
	if !has {
		return
	}
	for _, m := range []map[string][]string{o.Packages, o.Groups, o.Paths} {
		for p, ds := range m {
			ours := false
			for _, d := range ds {
				ours = ours || mine[d]
			}
			if ours {
				continue
			}
			for _, d := range ds {
				n := not[d]
				if n.Paths == nil {
					n.Paths = map[string][]string{}
				}
				n.Paths[repo] = append(n.Paths[repo], p)
				not[d] = n
			}
		}
	}
	for _, n := range not {
		sort.Strings(n.Paths[repo])
	}
}

// sealed stamps the card with when it was computed and the digest of the
// rest.
func (c SeatCard) sealed(now time.Time) SeatCard {
	c.AsOf, c.Hash = time.Time{}, ""
	if raw, err := json.Marshal(c); err == nil {
		sum := sha256.Sum256(raw)
		c.Hash = hex.EncodeToString(sum[:8])
	}
	c.AsOf = now.UTC()
	return c
}

// scannedRepos are the repositories the last round scanned.
func (s *Scanner) scannedRepos() []string {
	var repos []string
	if raw, err := s.kept().Read(keptRepos); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &repos)
	}
	sort.Strings(repos)
	return repos
}
