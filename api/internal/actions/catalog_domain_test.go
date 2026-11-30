package actions

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

// Origin: the domain inventory of 2026-11-30 (LAW-10 一, item 6) found the
// catalog's 51 actions carried no domain, so nobody could say who answers
// for an action's effect. Every action names a registered domain, and an
// action whose route is a registered contract names that contract's domain.
func TestEveryActionNamesItsDomain(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller failed")
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(file), "..", "..", "..", "config", "domain-ownership.json"))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Domains []struct {
			ID        string `json:"id"`
			Contracts struct {
				RequestResponse []struct {
					Method string `json:"method"`
					Path   string `json:"path"`
				} `json:"request_response"`
			} `json:"contracts"`
		} `json:"domains"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	ids := map[string]bool{}
	route := map[string]string{}
	for _, d := range doc.Domains {
		ids[d.ID] = true
		for _, c := range d.Contracts.RequestResponse {
			route[c.Method+" "+c.Path] = d.ID
		}
	}
	for _, a := range Catalog() {
		if !ids[a.Domain] {
			t.Errorf("%s: domain %q is not in config/domain-ownership.json", a.ID, a.Domain)
			continue
		}
		if a.Pattern == "" {
			continue
		}
		if want, ok := route[a.Method+" "+a.Pattern]; ok && want != a.Domain {
			t.Errorf("%s: domain %q, but its route %s %s is %s's contract", a.ID, a.Domain, a.Method, a.Pattern, want)
		}
		if got := a.View().Domain; got != a.Domain {
			t.Errorf("%s: GET /api/v1/actions says domain %q, catalog %q", a.ID, got, a.Domain)
		}
	}
}
