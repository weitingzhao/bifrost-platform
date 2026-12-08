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
	sh := domainShapes(domains, uses, map[string]int{"tight": 2}, nil)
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
	for _, d := range domainShapes(root, uses, nil, nil).Domains {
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
	n := domainShapes(domains, nil, nil, nil)
	if n.Measured || n.Why == "" || len(n.Domains) != 0 {
		t.Errorf("unmeasured: %+v", n)
	}
	if d := domainShapes(domains, uses, nil, nil).Domains; d[1].Workloads != nil {
		t.Errorf("workloads not read are null, not 0: %+v", d[1])
	}
}

// Test source: m_01M9BPJCZB (the chief of staff: how big is the base once
// the parts other lines hold through line_slices are taken out). A slice's
// own path wins over the building it sits in; seat "" is the domain's core.
func TestShapePartsGroupTheBaseBySeatAndBuilding(t *testing.T) {
	var domains []contractDomain
	if err := json.Unmarshal([]byte(`[{"id":"base","buildings":[
	 {"id":"bus","paths":["api/internal/bus"]},
	 {"id":"observe","paths":["api/internal/opsagent","api/internal/telemetry"]},
	 {"id":"map","paths":["api/internal/catalog"]}]},
	 {"id":"other"}]`), &domains); err != nil {
		t.Fatal(err)
	}
	uses := &Uses{Base: "base", Packages: []GoPackage{
		{Dir: "api/internal/bus", Domain: "base"},
		{Dir: "api/internal/bus/gate", Domain: "base", Imports: []string{"api/internal/bus", "api/internal/catalog"}},
		{Dir: "api/internal/opsagent", Domain: "base", Imports: []string{"api/internal/bus"}},
		{Dir: "api/internal/telemetry", Domain: "base"},
		{Dir: "api/internal/catalog", Domain: "base", Imports: []string{"api/internal/telemetry"}},
		{Dir: "api/internal/actor", Domain: "base"},
		{Dir: "api/internal/x", Domain: "other", Imports: []string{"api/internal/bus"}},
	}}
	slices := []CapSlice{
		{Seat: "8-2", Domain: "base", Buildings: []string{"bus"}, Paths: []string{"api/internal/opsagent"}},
		{Seat: "0-2", Domain: "base", Buildings: []string{"map"}},
		{Seat: "9-9", Domain: "other", Paths: []string{"api/internal/x"}},
	}
	sh := domainShapes(domains, uses, nil, slices)
	var base DomainShape
	for _, d := range sh.Domains {
		if d.ID == "base" {
			base = d
		}
	}
	seat := map[string]ShapePart{}
	for _, p := range base.BySeat {
		seat[p.ID] = p
	}
	if s := seat["8-2"]; s.Packages != 3 || s.ImportsIn != 2 || s.ImportsOut != 1 {
		t.Errorf("8-2 holds bus and opsagent: %+v", s)
	}
	if s := seat[""]; s.Packages != 2 || s.DomainShare != 2.0/6 || s.RepoShare != 2.0/7 {
		t.Errorf("the core is what no slice holds: %+v", s)
	}
	if s := seat["0-2"]; s.Packages != 1 || s.ImportsOut != 1 {
		t.Errorf("0-2: %+v", s)
	}
	b := map[string]ShapePart{}
	for _, p := range base.ByBuilding {
		b[p.ID] = p
	}
	if b["bus"].Packages != 2 || b["observe"].Packages != 2 || b["map"].Packages != 1 || b[""].Packages != 1 {
		t.Errorf("by building: %+v", base.ByBuilding)
	}
	for _, d := range sh.Domains {
		if d.ID == "other" && (d.BySeat == nil || d.ByBuilding == nil || d.BySeat[0].ID != "9-9") {
			t.Errorf("a domain with slices but no buildings: %+v", d)
		}
	}
}
