package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"sort"

	"gopkg.in/yaml.v3"
)

// The Trade API's domain registry (class trade-api-domain) against the
// gateway: each registered domain is probed in every environment as the
// connectivity matrix probes it, and counts as live where its own process
// answered.

const keptTradeDomains = "trade-api-domains"

type keptTradeDomainSet struct {
	Commit string   `json:"commit"`
	IDs    []string `json:"ids"`
}

// TradeRouteProbe is one registered domain probed in one environment.
type TradeRouteProbe struct {
	ID, Env, Detail string
	OK              bool
}

// keepTradeDomains keeps the registry's domain ids when repo holds the
// index's class trade-api-domain.
func (s *Scanner) keepTradeDomains(repo string, t Tree) {
	src, file, ok := s.classSource("trade-api-domain")
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil || !found {
		return
	}
	var doc struct {
		Domains []struct {
			ID string `yaml:"id"`
		} `yaml:"domains"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		slog.Warn("catalog: trade api domains", "err", err)
		return
	}
	k := keptTradeDomainSet{Commit: t.Commit, IDs: []string{}}
	for _, d := range doc.Domains {
		if d.ID != "" {
			k.IDs = append(k.IDs, d.ID)
		}
	}
	if out, err := json.Marshal(k); err == nil {
		_ = s.kept().Write(keptTradeDomains, out)
	}
}

// tradeDomainCheck compares the kept registry with the gateway's answers: a
// registered domain no environment answered from its own process is not
// live (each failing environment is named); a domain probed but not
// registered is not registered. The probe reads the platform's own route
// list, which TestTradeRoutesMatchRegistry keeps equal to the registry on a
// commit, so a difference here is a registry on main the running platform
// does not have yet.
func (s *Scanner) tradeDomainCheck(ctx context.Context, probe func(context.Context) ([]TradeRouteProbe, bool)) ClassCheck {
	c := ClassCheck{Class: "trade-api-domain", NotRegistered: []string{}, NotLive: []string{}, Problems: []string{}}
	raw, err := s.kept().Read(keptTradeDomains)
	var k keptTradeDomainSet
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		c.Note = "no scan has kept the Trade API domain registry yet"
		return c
	}
	if probe == nil {
		c.Note = "this platform does not probe the Trade gateway"
		return c
	}
	results, ok := probe(ctx)
	if !ok || len(results) == 0 {
		c.Note = "the Trade gateway could not be probed"
		return c
	}
	answered, probed, failed := map[string]bool{}, map[string]bool{}, map[string][]string{}
	envs := map[string]bool{}
	for _, r := range results {
		probed[r.ID], envs[r.Env] = true, true
		if r.OK {
			answered[r.ID] = true
		} else {
			failed[r.ID] = append(failed[r.ID], r.Env+": "+r.Detail)
		}
	}
	registered := map[string]bool{}
	for _, id := range k.IDs {
		registered[id] = true
		switch {
		case !probed[id]:
			c.NotLive = append(c.NotLive, id+" (the running platform does not probe it)")
		case !answered[id]:
			sort.Strings(failed[id])
			c.NotLive = append(c.NotLive, fmt.Sprintf("%s (%v)", id, failed[id]))
		}
	}
	for id := range probed {
		if !registered[id] {
			c.NotRegistered = append(c.NotRegistered, id)
		}
	}
	for id, f := range failed {
		if answered[id] {
			sort.Strings(f)
			c.Problems = append(c.Problems, fmt.Sprintf("%s answers in some environments, not in %v", id, f))
		}
	}
	sort.Strings(c.NotLive)
	sort.Strings(c.NotRegistered)
	sort.Strings(c.Problems)
	c.Measured, c.Registered, c.Live = true, len(k.IDs), len(k.IDs)-len(c.NotLive)
	c.Note = fmt.Sprintf("the registry's domains (%.8s) against the gateway in %d environments, each answered by its own process as the connectivity matrix checks; problems are domains that fail in some environments", k.Commit, len(envs))
	return c
}
