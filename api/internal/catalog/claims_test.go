package catalog

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-11-30, the legislation line's census of the four repositories: 1200+
// files held only by a fallback or a wide row, 102 rows of the pool's first
// review, 20 rows naming several domains, and ids (tenant, owner) no domain
// has; counted by agents once. The scan counts them each round. The
// controls: a narrow row of one domain is none of these, and a payload
// repository is out of scope.
func TestClaimsCountWideWeakMixedAndUnknown(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	repos, _ := json.Marshal([]string{"plat", "pay"})
	_ = s.kept().Write(keptRepos, repos)
	rev, _ := json.Marshal(map[string]map[string]Review{"pay": {".": {Verdict: VerdictClaim, Domain: "payload"}}})
	_ = s.kept().Write(keptOthers, rev)
	files := []string{"api/internal/x/a.go", "api/internal/x/b.go", "README.md", "config/a.yaml", "loose/z.txt"}
	for i := 0; i < WideFiles; i++ {
		files = append(files, "agent-config/f"+itoa(i)+".md")
	}
	table, err := ParseTable([]byte(`{"packages":{"api/internal/x":{"domains":["foundation"],"basis":"x"}},
		"paths":{"agent-config":{"domains":["coordination"]},".":{"domains":["tenant"]},"config/a.yaml":{"domains":["foundation","delivery"],"basis":"2026-11-21 first review of the unperceived pool"}}}`), nil)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Date(2026, 11, 30, 0, 0, 0, 0, time.UTC)
	s.keepClaims("plat", Tree{Commit: "c1", Files: files}, &table, now)
	s.keepClaims("pay", Tree{Commit: "c2", Files: []string{"a"}}, nil, now)
	r := s.claims([]DomainStatus{{ID: "foundation"}, {ID: "coordination"}, {ID: "delivery"}})
	if r == nil {
		t.Fatal("nil")
	}
	if r.Files != len(files) || r.Wide != WideFiles || r.Unrowed != 1 || r.Narrow != 4 {
		t.Errorf("split %+v", r)
	}
	if r.WeakRows != 1 || r.MixedRows != 1 || r.MixedFiles != 1 || r.Unknown["tenant"] != 1 {
		t.Errorf("rows %+v", r)
	}
	if len(r.OutOfScope) != 1 || r.OutOfScope[0] != "pay" || len(r.Repos) != 1 {
		t.Errorf("scope %+v", r)
	}
	if len(r.WideList) != 1 || !strings.HasPrefix(r.WideList[0], "plat:agent-config [coordination]") {
		t.Errorf("wide list %v", r.WideList)
	}
}
