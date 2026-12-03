package catalog

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// 2026-12-02, the workshop's seat onboarding (a seat's bounds are given by
// the system, not hand-written): the card's "what I own", "what I open" and
// "what is not mine" had no read; each line copied them into its charter by
// hand. One read answers them from the ownership table and the roster, by
// seat or by the thread sitting it. The controls: a thread that is only a
// seat's liaison finds that seat when it sits none itself; a seat of no
// domain gets no rows and says why; an unknown seat is 404.
func TestASeatsCardIsComputedFromTheMap(t *testing.T) {
	now := time.Date(2026, 12, 2, 23, 0, 0, 0, time.UTC)
	s := statusScanner(t, now)
	s.KeepStatus(context.Background(), StatusInputs{})
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	s.keepSeats("infra", Tree{Commit: "r1", Files: []string{"c/seats.yaml", "c/cards/1-plan.yaml"}, Read: func(p string) ([]byte, bool, error) {
		if p == "c/cards/1-plan.yaml" {
			return []byte("who: plan line\n"), true, nil
		}
		return []byte(`seats:
  - {id: 1-plan, charter: p.md, domain_id: plan, also_domain_ids: [owner], kind: owner, session: local_aaaa}
  - {id: 9-tenant, charter: t.md, domain_id: tenant, kind: owner, session: null, liaison: local_bbbb}
temporary:
  - {id: visit-1, domain_id: null, kind: temporary, invited_by: 1-plan, session: local_cccc}
`), true, nil
	}})
	infra, _ := json.Marshal(Owners{Repo: "infra", Commit: "i1", HasTable: true, Packages: map[string][]string{},
		Groups: map[string][]string{}, Paths: map[string][]string{"docs/plan": {"plan"}, "docs/tenant": {"tenant"}}})
	_ = s.kept().Write(keptOwners("infra"), infra)
	repos, _ := json.Marshal([]string{"home", "infra", ClusterRepo})
	_ = s.kept().Write(keptRepos, repos)

	c, ok := s.SeatCardOf("", "thread:local_aaaa")
	if !ok || c.Seat.Seat != "1-plan" {
		t.Fatalf("by thread %+v", c.Seat)
	}
	if len(c.Domains) != 2 || c.Domains[0].ID != "plan" || c.Domains[1].ID != "owner" {
		t.Errorf("domains %+v", c.Domains)
	}
	if len(c.Domains[0].Packages) != 1 || c.Domains[0].Packages[0].Path != "api/internal/a" {
		t.Errorf("packages %+v", c.Domains[0].Packages)
	}
	if rows := c.Elsewhere["infra"]["plan"]; len(rows) != 1 || rows[0].Path != "docs/plan" || len(c.Elsewhere["infra"]) != 1 {
		t.Errorf("elsewhere %+v", c.Elsewhere)
	}
	if n, ok := c.NotMine["tenant"]; !ok || len(c.NotMine) != 1 || len(n.Paths["infra"]) != 1 || n.Paths["infra"][0] != "docs/tenant" {
		t.Errorf("not mine %+v", c.NotMine)
	}
	if c.Hash == "" || c.AsOf.IsZero() || c.Neighbors == nil {
		t.Errorf("hash %q as_of %v neighbors %v", c.Hash, c.AsOf, c.Neighbors)
	}
	if again, _ := s.SeatCardOf("1-plan", ""); again.Hash != c.Hash {
		t.Errorf("the same card by id hashes %q, by thread %q", again.Hash, c.Hash)
	}
	if c.Roster.Commit != "r1" || c.Table.Repo != "home" || c.Card == nil {
		t.Errorf("roster %+v table %+v card %v", c.Roster, c.Table, c.Card)
	}
	if l, ok := s.SeatCardOf("", "local_bbbb"); !ok || l.Seat.Seat != "9-tenant" || l.Seat.Via != "liaison" {
		t.Errorf("liaison %+v", l.Seat)
	}
	if v, ok := s.SeatCardOf("visit-1", ""); !ok || len(v.Domains) != 0 || v.Note == "" {
		t.Errorf("temporary %+v", v)
	}
	rec := httptest.NewRecorder()
	SeatRoute{Scanner: s}.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/catalog/seat?id=nobody", nil))
	if rec.Code != http.StatusNotFound {
		t.Errorf("unknown seat %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	SeatRoute{Scanner: s}.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/catalog/seat", nil))
	if rec.Code != http.StatusBadRequest {
		t.Errorf("no id %d", rec.Code)
	}
}
