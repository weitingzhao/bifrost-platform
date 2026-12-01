package catalog

import (
	"strings"
	"testing"
)

// 2026-12-01, the foundation line (LAW-10.7, measure before any gate,
// LAW-17 four): the payload domain's Go packages in the platform (14 on
// 12-01) and their Go files go into the day's point, reported only. The
// controls: a package of another domain and a file outside a payload
// package are not counted; a package new since the day before is listed as
// added, one gone as removed.
func TestPayloadPackagesAreKeptByDay(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	table := Table{Packages: map[string]bool{"api/internal/marketdata": true, "api/internal/ibgateway": true, "api/internal/catalog": true},
		Domains: map[string][]string{"api/internal/marketdata": {"payload"}, "api/internal/ibgateway": {"payload"}, "api/internal/catalog": {"foundation"}}}
	s.keepPayload(Tree{Commit: "c", Files: []string{"api/internal/marketdata/a.go", "api/internal/marketdata/a_test.go", "api/internal/ibgateway/b.go", "api/internal/catalog/c.go", "api/internal/marketdata/README.md"}}, table)
	prev := []DailyPoint{{Date: "2026-11-30", Payload: &DailyPayload{List: []string{"api/internal/marketdata", "api/internal/research"}}}}
	p := s.dailyPayload(prev, "2026-12-01")
	if p == nil || p.Packages != 2 || p.GoFiles != 3 || p.TestFiles != 1 {
		t.Fatalf("%+v", p)
	}
	if strings.Join(p.Added, ",") != "api/internal/ibgateway" || strings.Join(p.Removed, ",") != "api/internal/research" {
		t.Errorf("added %v removed %v", p.Added, p.Removed)
	}
}
