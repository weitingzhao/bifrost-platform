package catalog

import "testing"

// m_01M9E5RA3K: the tests of a domain, judged once.
func TestADomainsTests(t *testing.T) {
	c := &Capabilities{
		Domains: []CapDomainSense{{ID: "plan", About: "plans"}, {ID: "owner"}, {ID: "ui", About: "pages"}},
		Lines: []CapLine{
			{Seat: "a", Domains: []string{"plan"}, Shared: map[string][]string{"plan": {"b"}}},
			{Seat: "b", Domains: []string{"plan"}, Shared: map[string][]string{"plan": {"a"}}},
			{Seat: "c", Slices: []CapSlice{{Seat: "c", Domain: "ui"}}},
		},
		TableUses: []CapTableUse{{Domain: "plan", Table: "agentrt.x", Owner: "ui", Writes: []string{"p"}}},
	}
	st := &Status{
		Claims:     &ClaimsReading{MixedBy: map[string]int{"plan": 3}},
		Shape:      &Shape{Measured: true, Domains: []DomainShape{{ID: "plan", Packages: 9, Verdict: "big"}, {ID: "owner"}}},
		References: []Reference{{Kind: "import", From: "plan", To: "ui", Unregistered: 1}, {Kind: "event", From: "ui", To: "plan", Unregistered: 1}},
	}
	testDomains(c, st)
	got := map[string]DomainTest{}
	for _, d := range c.Domains {
		for _, x := range d.Tests {
			got[d.ID+" "+x.Key] = x
		}
	}
	if len(got) != 18 {
		t.Fatalf("%+v", got)
	}
	for key, gap := range map[string]string{
		"plan line": "2 lines hold the same part: a, b", "plan size": "judged big", "plan links": "links outside contracts to ui",
		"plan tables": "uses other domains' tables: agentrt.x (ui, written)", "plan files": "3 files another domain owns too", "owner about": "says nothing of what it is",
	} {
		if x := got[key]; x.Met == nil || *x.Met || x.NA || x.Gap != gap {
			t.Errorf("%s fails: %+v", key, x)
		}
	}
	for _, key := range []string{"plan about", "ui line", "ui links", "ui tables", "owner files"} {
		if x := got[key]; x.Met == nil || !*x.Met || x.Gap != "" {
			t.Errorf("%s passes: %+v", key, x)
		}
	}
	for _, key := range []string{"owner line", "owner size", "owner links", "owner tables"} {
		if x := got[key]; !x.NA || x.Met != nil {
			t.Errorf("%s has nothing to judge: %+v", key, x)
		}
	}
	if x := got["ui size"]; x.NA || x.Met != nil || x.Gap != "" {
		t.Errorf("not measured: %+v", x)
	}
	if g := domainTestsScore(c.Domains); g == nil || *g != (GoodOf{7, 13}) {
		t.Errorf("score %+v", g)
	}
	if g := classesScore([]ClassCheck{{Measured: true}, {Measured: true, NotLive: []string{"x"}}, {}}); g == nil || *g != (GoodOf{1, 2}) {
		t.Errorf("classes %+v", g)
	}
	if domainTestsScore(nil) != nil || classesScore(nil) != nil {
		t.Error("nothing judged is not measured, not 0")
	}
}
