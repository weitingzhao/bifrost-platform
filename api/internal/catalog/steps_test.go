package catalog

import (
	"fmt"
	"testing"
	"time"
)

type badKept struct{ memKept }

func (badKept) Read(string) ([]byte, error) { return nil, fmt.Errorf("down") }

// Test source: m_01M9E02Z63 (the page shows a problem and then that it moved).
func TestStandardSteps(t *testing.T) {
	k := memKept{}
	s := &Scanner{Kept: k}
	round := func(v *int, n int) []Step[int] {
		rows := []CapStandard{{ID: "S14", Value: v, Measured: v != nil}}
		s.keepStandardSteps(rows, time.Unix(int64(n), 0).UTC(), fmt.Sprintf("c%d", n))
		return rows[0].Steps
	}
	i := func(n int) *int { return &n }
	// the seed: 39 before the first round, so its first value is a step
	got := round(i(27), 1)
	if len(got) != 1 || got[0].From != 39 || got[0].To != 27 || got[0].Commit != "c1" {
		t.Fatalf("first: %+v", got)
	}
	if got = round(i(27), 2); len(got) != 1 {
		t.Errorf("same value is no step: %+v", got)
	}
	if got = round(nil, 3); len(got) != 1 {
		t.Errorf("not measured is no step and loses none: %+v", got)
	}
	if got = round(i(30), 4); len(got) != 2 || got[1].From != 27 {
		t.Errorf("second: %+v", got)
	}
	for n := 5; n < 40; n++ {
		got = round(i(n*2), n)
	}
	if len(got) != maxSteps || got[maxSteps-1].To != 78 {
		t.Errorf("keeps the last %d: %d", maxSteps, len(got))
	}
	b := badKept{k}
	was := string(k[keptStandardSteps])
	(&Scanner{Kept: b}).keepStandardSteps([]CapStandard{{ID: "S14", Value: i(1), Measured: true}}, time.Now(), "x")
	if string(k[keptStandardSteps]) != was {
		t.Error("a failed read must not write over the kept steps")
	}
}

func TestShapeSteps(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	sh := func(n int, share float64) *Shape {
		return &Shape{Measured: true, Domains: []DomainShape{{ID: "foundation", Packages: n, PackageShare: share, Verdict: "big"}, {ID: "plan", Packages: 1}}}
	}
	a := sh(89, 0.39)
	s.keepShapeSteps(a, time.Unix(1, 0), "c1")
	if len(a.Domains[0].Steps)+len(a.Domains[1].Steps) != 0 {
		t.Fatalf("as the seed, and a domain first seen: no step: %+v", a.Domains)
	}
	b := sh(89, 0.38)
	s.keepShapeSteps(b, time.Unix(2, 0), "c2")
	if len(b.Domains[0].Steps) != 0 {
		t.Errorf("the share alone is no step: %+v", b.Domains[0].Steps)
	}
	c := sh(61, 0.27)
	s.keepShapeSteps(c, time.Unix(3, 0), "c3")
	if st := c.Domains[0].Steps; len(st) != 1 || st[0].From.Packages != 89 || st[0].From.PackageShare != 38 || st[0].To.Packages != 61 || st[0].Commit != "c3" {
		t.Errorf("%+v", st)
	}
}
