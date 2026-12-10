package catalog

import (
	"context"
	"strings"
	"testing"
	"time"
)

// m_01M9E5KAA5: one scan round saw platform-workers restarting, and every
// domain without a workload of its own turned problem at once.
func TestARestartSeenByOneRoundTurnsNoLight(t *testing.T) {
	now := time.Date(2026, 12, 9, 19, 41, 0, 0, time.UTC)
	s := statusScanner(t, now)
	s.Now = func() time.Time { return now }
	ready := 0
	in := StatusInputs{Health: func() map[string]Health {
		return map[string]Health{"ns-tenant/api": {Desired: 1, Ready: ready, Judged: true}}
	}}
	alive := func() Light { return byID(s.ComputeStatus(context.Background(), in))["tenant"].Alive }
	if l := alive(); l.Value != Good || !strings.Contains(l.Why, "ns-tenant/api 0/1") {
		t.Errorf("first seen short: %+v", l)
	}
	now = now.Add(Every)
	if l := alive(); l.Value != Bad {
		t.Errorf("still short a round later: %+v", l)
	}
	ready = 1
	if l := alive(); l.Value != Good || strings.Contains(l.Why, "0/1") {
		t.Errorf("ready again: %+v", l)
	}
	ready, now = 0, now.Add(Every)
	if l := alive(); l.Value != Good {
		t.Errorf("a later restart starts again: %+v", l)
	}
	h := hostedLight([]string{"p/api", "p/workers"}, map[string]Health{
		"p/api": {Desired: 1, Ready: 1, Judged: true}, "p/workers": {Desired: 1, Judged: true, Settling: true}})
	if h.Value != Good || !strings.Contains(h.Why, "p/workers 0/1 ready (just now, not counted yet)") {
		t.Errorf("hosted: %+v", h)
	}
}

// m_01M9H4PXBZ, 2026-12-10 23:25Z: two releases seven minutes apart, each
// scanned by the workers as they started, turned six domains bad.
func TestReleasesMinutesApartTurnNoLight(t *testing.T) {
	now := time.Date(2026, 12, 10, 23, 18, 18, 0, time.UTC)
	s := statusScanner(t, now)
	s.Now = func() time.Time { return now }
	rolling := true
	in := StatusInputs{Health: func() map[string]Health {
		return map[string]Health{"ns-tenant/api": {Desired: 1, Judged: true, Rolling: rolling}}
	}}
	alive := func() Light { return byID(s.ComputeStatus(context.Background(), in))["tenant"].Alive }
	alive()
	now = now.Add(7 * time.Minute)
	if l := alive(); l.Value != Good || !strings.Contains(l.Why, "ns-tenant/api 0/1") {
		t.Errorf("the second release: %+v", l)
	}
	// The release hung past its deadline: no longer under way, it counts.
	rolling, now = false, now.Add(Every)
	if l := alive(); l.Value != Bad {
		t.Errorf("not under way and still short: %+v", l)
	}
}

func TestProgressKeepsADaysScores(t *testing.T) {
	now := time.Date(2026, 12, 9, 19, 0, 0, 0, time.UTC)
	s := statusScanner(t, now)
	st := Status{Domains: []DomainStatus{{ID: "a", Overall: Good}, {ID: "b", Overall: Problem}}}
	p := ProgressPoint{Date: "2026-12-09"}
	s.score(&p, &st, nil)
	if p.DomainsGood == nil || *p.DomainsGood != (GoodOf{1, 2}) || p.OnMap == nil || p.OnMap.Of == 0 || p.Reviewed == nil {
		t.Fatalf("%+v", p)
	}
	// m_01M9EAARJ2: what was not measured is null, not 0.
	if p.McpTools != nil || p.Inventory != nil {
		t.Errorf("not measured: %+v", p)
	}
	st.Checks = []ClassCheck{{Class: "mcp-tool", Measured: true, Live: 230, NotRegistered: []string{"a", "b"}}}
	st.Inventory = []RepoCount{{Measured: true, OnMap: 9, Total: 10}, {Measured: true, OnMap: 5, Total: 5}, {Total: 7}}
	s.score(&p, &st, nil)
	if p.McpTools == nil || *p.McpTools != (GoodOf{228, 230}) || p.Inventory == nil || *p.Inventory != (GoodOf{14, 15}) {
		t.Errorf("%+v %+v", p.McpTools, p.Inventory)
	}
	if got := progressOf([]DailyPoint{{Date: "2026-12-08"}, {Date: "2026-12-09", Score: &p}}); len(got) != 1 || got[0].Date != "2026-12-09" {
		t.Errorf("only scored days: %+v", got)
	}
	if parts, bad := statusParts("progress"); bad != "" || !parts["progress"] {
		t.Errorf("progress is a part of its own: %v %q", parts, bad)
	}
}
