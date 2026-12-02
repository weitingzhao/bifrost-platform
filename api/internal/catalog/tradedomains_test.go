package catalog

import (
	"context"
	"encoding/json"
	"strings"
	"testing"
)

// Origin: 2026-12-02, the hard-coded facts sweep item 19: config/
// trade-api-domains.yaml was registry only, compared with nothing that runs.
// The gateway's answers by environment are what runs.
func TestTradeAPIDomainsAreComparedWithTheGateway(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "trade-api-domain", Sources: []string{"plat:config/trade-api-domains.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	body := "domains:\n  - id: monitor\n  - id: ops\n  - id: market\n  - id: future\n"
	s.keepTradeDomains("plat", Tree{Commit: "c1", Files: []string{"config/trade-api-domains.yaml"}, Read: func(string) ([]byte, bool, error) { return []byte(body), true, nil }})

	if c := s.tradeDomainCheck(context.Background(), nil); c.Measured {
		t.Fatalf("no probe, not measured: %+v", c)
	}
	probe := func(context.Context) ([]TradeRouteProbe, bool) {
		return []TradeRouteProbe{
			{ID: "monitor", Env: "prod", OK: true}, {ID: "monitor", Env: "stg", OK: true},
			{ID: "ops", Env: "prod", OK: false, Detail: "SPA answered"}, {ID: "ops", Env: "stg", OK: false, Detail: "502"},
			{ID: "market", Env: "prod", OK: true}, {ID: "market", Env: "stg", OK: false, Detail: "timeout"},
			{ID: "retired", Env: "prod", OK: true},
		}, true
	}
	c := s.tradeDomainCheck(context.Background(), probe)
	if !c.Measured || c.Registered != 4 || c.Live != 2 {
		t.Fatalf("%+v", c)
	}
	// ops answered nowhere; future is not probed by the running platform.
	if len(c.NotLive) != 2 || !strings.HasPrefix(c.NotLive[0], "future (the running platform") || !strings.Contains(c.NotLive[1], "ops (") {
		t.Errorf("not live %v", c.NotLive)
	}
	if len(c.NotRegistered) != 1 || c.NotRegistered[0] != "retired" {
		t.Errorf("not registered %v", c.NotRegistered)
	}
	// market answers on PROD and not on STG: a problem, not a dead domain.
	if len(c.Problems) != 1 || !strings.Contains(c.Problems[0], "market") || !strings.Contains(c.Problems[0], "stg: timeout") {
		t.Errorf("problems %v", c.Problems)
	}
}
