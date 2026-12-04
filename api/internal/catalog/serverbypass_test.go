package catalog

import (
	"reflect"
	"testing"
)

// 2026-12-03, TD-604: the server's imports around the domains' entries were
// counted by hand (go list) and no reading carried them. The base domain's
// packages, entry packages (*/assembly), the server itself and repeats are
// not counted; an unrowed package counts as unknown. Rule 2: nor are the
// server's own domain's packages (the foundation line, 2026-12-04: an import
// inside the server's domain crosses into no other).
func TestServerBypass(t *testing.T) {
	u := Uses{Base: "foundation", Packages: []GoPackage{
		{Dir: "api/internal/server", Domain: "assembly", Imports: []string{
			"api/internal/actor", "api/internal/owner/assembly", "api/internal/approvals",
			"api/internal/approvals/store", "api/internal/approvals", "api/internal/compute",
			"api/internal/nowhere", "api/internal/server", "api/internal/assemblyhelper",
		}},
		{Dir: "api/internal/actor", Domain: "foundation"},
		{Dir: "api/internal/owner/assembly", Domain: "owner"},
		{Dir: "api/internal/approvals", Domain: "approvals"},
		{Dir: "api/internal/approvals/store", Domain: "approvals"},
		{Dir: "api/internal/compute", Domain: "compute"},
		{Dir: "api/internal/assemblyhelper", Domain: "assembly"},
	}}
	got := serverBypass(u)
	want := &DailyServerBypass{Rule: ServerBypassRule, Package: "api/internal/server", Total: 4,
		ByDomain: map[string]int{"approvals": 2, "compute": 1, "unknown": 1},
		Pairs:    []string{"api/internal/approvals", "api/internal/approvals/store", "api/internal/compute", "api/internal/nowhere"}}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("got %+v, want %+v", got, want)
	}
	if serverBypass(Uses{Base: "foundation", Packages: []GoPackage{{Dir: "api/internal/actor"}}}) != nil {
		t.Fatal("no server package must read nil")
	}
}
