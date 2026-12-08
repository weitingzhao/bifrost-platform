package catalog

import (
	"encoding/json"
	"testing"
)

// Test source: m_01M9BK4KC2 (the SDK map block asked for size and cohesion
// per domain in one read, judged by the map line).
func TestDomainShapesCountSizeCohesionAndJudge(t *testing.T) {
	var domains []contractDomain
	if err := json.Unmarshal([]byte(`[
	 {"id":"base"},
	 {"id":"tight","contracts":{"request_response":[{"method":"GET","path":"/a"}]}},
	 {"id":"loose","contracts":{"request_response":[{"method":"GET","path":"/b"}]}},
	 {"id":"tiny"},
	 {"id":"store","contracts":{"shared_storage":[{"table":"t"}]}},
	 {"id":"owner","no_seat":"held by the Owner"}]`), &domains); err != nil {
		t.Fatal(err)
	}
	many := func(dir string, n int) []string {
		out := make([]string, n)
		for i := range out {
			out[i] = dir
		}
		return out
	}
	uses := &Uses{Base: "base", Packages: []GoPackage{
		{Dir: "b1", Domain: "base"}, {Dir: "b2", Domain: "base", Imports: []string{"b1"}},
		{Dir: "b3", Domain: "base"}, {Dir: "b4", Domain: "base"}, {Dir: "b5", Domain: "base"},
		{Dir: "t1", Domain: "tight", Imports: append(many("t2", 10), "b1", "l1")},
		{Dir: "t2", Domain: "tight"},
		{Dir: "l1", Domain: "loose", Imports: append(many("t1", 8), "l2", "l2", "fmt")},
		{Dir: "l2", Domain: "loose"},
		{Dir: "x1", Domain: "tiny"},
		{Dir: "m1", Domain: mixedDomain, Imports: []string{"t1"}},
	}}
	sh := domainShapes(domains, uses, map[string]int{"tight": 2})
	if !sh.Measured || sh.Packages != 10 || len(sh.Rules) == 0 {
		t.Fatalf("shape head: %+v", sh)
	}
	by := map[string]DomainShape{}
	for _, d := range sh.Domains {
		by[d.ID] = d
	}
	if b := by["base"]; b.Packages != 5 || b.Verdict != "big" || b.ImportsIn != 1 {
		t.Errorf("base holds half the packages: %+v", b)
	}
	if d := by["tight"]; d.ImportsIn != 10 || d.ImportsOut != 1 || d.ImportsBase != 1 || d.Verdict != "ok" || *d.Workloads != 2 || d.Routes != 1 {
		t.Errorf("tight: %+v", d)
	}
	if d := by["loose"]; d.ImportsIn != 2 || d.ImportsOut != 8 || d.Verdict != "loose" || *d.Cohesion != 0.2 {
		t.Errorf("loose: %+v", d)
	}
	if d := by["tiny"]; d.Verdict != "small" || d.Cohesion != nil || *d.Workloads != 0 {
		t.Errorf("tiny: %+v", d)
	}
	if d := by["store"]; d.Verdict != "ok" || d.Tables != 1 {
		t.Errorf("a domain that opens through storage only is ok: %+v", d)
	}
	if d := by["owner"]; d.Verdict != "ok" {
		t.Errorf("the Owner's domain is ok: %+v", d)
	}
	if sh.Domains[0].ID != "base" {
		t.Errorf("largest first: %+v", sh.Domains[0])
	}

	// the composition root imports the others by design: not loose
	root := append([]contractDomain{}, domains...)
	root[2].ID = "assembly"
	for i := range uses.Packages {
		if uses.Packages[i].Domain == "loose" {
			uses.Packages[i].Domain = "assembly"
		}
	}
	for _, d := range domainShapes(root, uses, nil).Domains {
		if d.ID == "assembly" && (d.Verdict != "ok" || d.ImportsOut != 8) {
			t.Errorf("assembly: %+v", d)
		}
	}
	for i := range uses.Packages {
		if uses.Packages[i].Domain == "assembly" {
			uses.Packages[i].Domain = "loose"
		}
	}

	// control: no package graph kept, no workloads read
	n := domainShapes(domains, nil, nil)
	if n.Measured || n.Why == "" || len(n.Domains) != 0 {
		t.Errorf("unmeasured: %+v", n)
	}
	if d := domainShapes(domains, uses, nil).Domains; d[1].Workloads != nil {
		t.Errorf("workloads not read are null, not 0: %+v", d[1])
	}
}
