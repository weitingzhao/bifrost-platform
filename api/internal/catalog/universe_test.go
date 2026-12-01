package catalog

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// 2026-12-01, the legislation line: five rounds of checkups each found
// something new because the map read the repositories from Gitea while the
// scans read a local checkout without bifrost-engine. The universe is the
// registry's foundation and shared repositories (payload left out) at the
// commit the round read; each checkup reports its coverage of it. The
// controls: a payload repository and a tier outside the two are left with
// a reason; a walls cell counts the files outside the wall sources as
// excluded with a reason, so it is complete; a reading of an older commit
// is not fresh.
func TestUniverseAndCheckupCoverage(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"plat:api/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"plat", "pay", "tool"})
	_ = s.kept().Write(keptRepos, repos)
	reg, _ := json.Marshal(keptRepoRows{Rows: []repoRow{{Name: "plat", Tier: "foundation"}, {Name: "pay", Tier: "shared"}, {Name: "tool", Tier: "tenant"}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	rev, _ := json.Marshal(map[string]map[string]Review{"pay": {".": {Verdict: VerdictClaim, Domain: "payload"}}})
	_ = s.kept().Write(keptOthers, rev)
	now := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	tree := Tree{Commit: "c2", Files: []string{"api/a.go", "api/logo.png", "README.md"}, Read: func(string) ([]byte, bool, error) { return []byte("x"), true, nil }}
	s.keepUniverse("plat", tree, now)
	s.keepWalls("plat", tree, now)
	s.keepClaims("plat", Tree{Commit: "c1", Files: tree.Files}, nil, now)
	u := s.universe()
	if len(u.Repos) != 1 || u.Repos[0].Files != 3 || u.Repos[0].FilesSHA256 == "" || u.Left["pay"] == "" || u.Left["tool"] != "tier tenant" {
		t.Fatalf("%+v", u)
	}
	c := s.coverage()
	byItem := map[string]CoverageRow{}
	for _, r := range c.Rows {
		byItem[r.Item] = r
	}
	w := byItem["walls"].Cells[0]
	if w.Read != 1 || w.Unaccounted != 0 || !w.Complete || !w.Fresh {
		t.Errorf("walls %+v", w)
	}
	if cl := byItem["claims"].Cells[0]; cl.Fresh || !cl.Complete {
		t.Errorf("claims read at c1 is not fresh: %+v", cl)
	}
	if h := byItem["homes"].Cells[0]; h.Note == "" || h.Complete {
		t.Errorf("homes never kept: %+v", h)
	}
	if byItem["residual"].Measured || c.Cells != 4 || c.Good != 2 {
		t.Errorf("rows %+v cells %d good %d", byItem["residual"], c.Cells, c.Good)
	}
}

// 2026-12-01, the legislation line's two scans run outside the map and
// report their coverage per repository; the matrix puts the last report in
// their row. The controls: a built-in item, an unknown item and a
// repository outside the universe are refused; a report of an older commit
// is kept but not fresh.
func TestCheckupReportsFillTheirRow(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 1, 1, 0, 0, 0, time.UTC) }}
	repos, _ := json.Marshal([]string{"plat"})
	_ = s.kept().Write(keptRepos, repos)
	reg, _ := json.Marshal(keptRepoRows{Rows: []repoRow{{Name: "plat", Tier: "foundation"}}})
	_ = s.kept().Write(keptRepoRegistry, reg)
	s.keepUniverse("plat", Tree{Commit: "c2", Files: []string{"a.go", "b.md", "c.sql"}}, time.Now())
	post := func(body string) int {
		rec := httptest.NewRecorder()
		CheckupRoute{Scanner: s}.ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/v1/catalog/checkup", strings.NewReader(body)))
		return rec.Code
	}
	if c := post(`{"item":"walls","rule":"1","repo":"plat","commit":"c2","read":3}`); c != http.StatusBadRequest {
		t.Errorf("built-in item: %d", c)
	}
	if c := post(`{"item":"other","rule":"1","repo":"plat","commit":"c2","read":3}`); c != http.StatusBadRequest {
		t.Errorf("unknown item: %d", c)
	}
	if c := post(`{"item":"residual","rule":"1","repo":"elsewhere","commit":"c2","read":3}`); c != http.StatusBadRequest {
		t.Errorf("outside the universe: %d", c)
	}
	if c := post(`{"item":"residual","rule":"3","repo":"plat","commit":"c2","read":2,"excluded":[{"path":"*.sql","why":"applied migrations are not edited","files":1}]}`); c != http.StatusOK {
		t.Fatalf("report: %d", c)
	}
	if c := post(`{"item":"comments","rule":"1","repo":"plat","commit":"c1","read":3}`); c != http.StatusOK {
		t.Fatalf("old commit kept: %d", c)
	}
	cov := s.coverage()
	got := map[string]CoverageCell{}
	for _, r := range cov.Rows {
		if len(r.Cells) > 0 {
			got[r.Item] = r.Cells[0]
		}
	}
	if c := got["residual"]; !c.Complete || !c.Fresh || c.Read != 2 {
		t.Errorf("residual %+v", c)
	}
	if c := got["comments"]; c.Fresh {
		t.Errorf("comments at c1 is not fresh: %+v", c)
	}
}
