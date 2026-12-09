package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net"
	"path"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"

	"gopkg.in/yaml.v3"

	"github.com/weitingzhao/bifrost-platform/api/internal/bus/registry"
)

// Classes the map reconciles against the running system besides the trees
// (2026-11-21, main line "看得见、感知得到": 7 of 18 classes were reconciled;
// a registry-only class cannot show what is missing from it). Each check
// compares what a registry says with what the system says each round, and
// keeps both differences; it refuses nothing.

// TopologyPath is the registry of machines (class node).
const TopologyPath = "config/topology.yaml"

// ClassCheck is one class compared with the running system.
type ClassCheck struct {
	Class string `json:"class"`
	// Registered is what the registry says exists; Live what the system
	// says; NotRegistered are live but not in the registry, NotLive in the
	// registry but not live.
	Registered    int      `json:"registered"`
	Live          int      `json:"live"`
	NotRegistered []string `json:"not_registered"`
	NotLive       []string `json:"not_live"`
	// Problems are rows the registry holds that break its own rules.
	Problems []string `json:"problems,omitempty"`
	// Expected are differences that are no difference: a chart's own rule
	// groups, an event type silent in the window. Note says which.
	Expected []string `json:"expected,omitempty"`
	// Naming are the sitting seats that break the map line's naming rule
	// (class seat only, each prefixed "naming:"; charter 0-2-catalog section 7): measured, not
	// problems of the registry.
	Naming []string `json:"naming,omitempty"`
	// Tiers counts the live repositories of each registry tier (class
	// repository only).
	Tiers map[string]int `json:"tiers,omitempty"`
	// Running is where the live sessions are (class agent-session only).
	Running  []RunningOn `json:"running,omitempty"`
	Measured bool        `json:"measured"`
	Note     string      `json:"note,omitempty"`
}

const keptTopology = "topology"

// topologyClaims are the machines topology.yaml says are cluster nodes, by
// IP (the key topologyview joins the node list on).
type topologyClaims struct {
	Commit string            `json:"commit"`
	Nodes  map[string]string `json:"nodes"` // IP -> the file's id
}

// keepTopology keeps the machines the table repository's topology.yaml claims
// as cluster nodes.
func (s *Scanner) keepTopology(t Tree) {
	raw, ok, err := t.Read(TopologyPath)
	if err != nil || !ok {
		return
	}
	var doc struct {
		Nodes []struct {
			ID           string `yaml:"id"`
			Host         string `yaml:"host"`
			InK3sCluster bool   `yaml:"in_k3s_cluster"`
		} `yaml:"nodes"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		slog.Warn("catalog: topology", "err", err)
		return
	}
	c := topologyClaims{Commit: t.Commit, Nodes: map[string]string{}}
	for _, n := range doc.Nodes {
		if n.InK3sCluster && net.ParseIP(n.Host) != nil {
			c.Nodes[n.Host] = n.ID
		}
	}
	if out, err := json.Marshal(c); err == nil {
		if err := s.kept().Write(keptTopology, out); err != nil {
			slog.Warn("catalog: keep topology", "err", err)
		}
	}
}

// nodeCheck compares the kept claims with the cluster's nodes (IP -> name).
func (s *Scanner) nodeCheck(ctx context.Context, nodes func(context.Context) (map[string]string, bool)) ClassCheck {
	c := ClassCheck{Class: "node", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptTopology)
	if err != nil || raw == nil {
		c.Note = "no scan has kept " + TopologyPath + " yet"
		return c
	}
	var claims topologyClaims
	if json.Unmarshal(raw, &claims) != nil {
		c.Note = "the kept topology does not read"
		return c
	}
	if nodes == nil {
		c.Note = "this platform does not read a cluster"
		return c
	}
	live, ok := nodes(ctx)
	if !ok {
		c.Note = "the cluster's node list could not be read"
		return c
	}
	c.Measured, c.Registered, c.Live = true, len(claims.Nodes), len(live)
	for ip, name := range live {
		if _, in := claims.Nodes[ip]; !in {
			c.NotRegistered = append(c.NotRegistered, name+" ("+ip+")")
		}
	}
	for ip, id := range claims.Nodes {
		if _, in := live[ip]; !in {
			c.NotLive = append(c.NotLive, id+" ("+ip+")")
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	return c
}

const keptSeats = "seats"

// keptSeatRoster is the seat roster and the charter pages beside it, as the
// scan of the repository the index names for class seat read them.
type keptSeatRoster struct {
	Repo     string    `json:"repo"`
	Commit   string    `json:"commit"`
	Path     string    `json:"path"`
	Charters []string  `json:"charters"`
	Rows     []seatRow `json:"rows"`
	// Outside are the threads that sit no seat but send and receive
	// (outside_seats); not compared with the charter pages.
	Outside []seatRow `json:"outside,omitempty"`
}

// seatSource is where the index says the seat roster is ("<repo>:<path>").
func (s *Scanner) seatSource() (repo, file string, ok bool) { return s.classSource("seat") }

// classSource is a class's first source in the kept index, "<repo>:<path>".
func (s *Scanner) classSource(class string) (repo, file string, ok bool) {
	raw, err := s.kept().Read(keptIndex)
	if err != nil || raw == nil {
		return "", "", false
	}
	var ix Index
	if json.Unmarshal(raw, &ix) != nil {
		return "", "", false
	}
	for _, c := range ix.Classes {
		if c.Class != class || len(c.Sources) == 0 {
			continue
		}
		repo, file, ok = strings.Cut(c.Sources[0], ":")
		return repo, file, ok && repo != "" && file != ""
	}
	return "", "", false
}

// keepSeats keeps the roster and its charter pages when repo is the one the
// index names for class seat. The platform names no repository: the index
// does.
func (s *Scanner) keepSeats(repo string, t Tree) {
	srcRepo, file, ok := s.seatSource()
	if !ok || srcRepo != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil || !found {
		return
	}
	var doc struct {
		SeatRows  []seatRow `yaml:"seats"`
		Temporary []seatRow `yaml:"temporary"`
		Outside   []seatRow `yaml:"outside_seats"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		slog.Warn("catalog: seats", "err", err)
		return
	}
	s.keepRosterAsWritten(repo, t, file, raw)
	k := keptSeatRoster{Repo: repo, Commit: t.Commit, Path: file, Charters: []string{}}
	dir := path.Dir(file)
	for _, f := range t.Files {
		if path.Dir(f) == dir && strings.HasSuffix(f, ".md") && !strings.EqualFold(path.Base(f), "README.md") {
			k.Charters = append(k.Charters, path.Base(f))
		}
	}
	sort.Strings(k.Charters)
	k.Rows = append(append([]seatRow{}, doc.SeatRows...), doc.Temporary...)
	k.Outside = doc.Outside
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptSeats, out); err != nil {
			slog.Warn("catalog: keep seats", "err", err)
		}
	}
	if at, err := json.Marshal(s.now().UTC()); err == nil {
		_ = s.kept().Write(keptSeatsAt, at)
	}
}

// seatRow is one row of the roster as far as the check reads it.
type seatRow struct {
	ID        string  `json:"id" yaml:"id"`
	Charter   string  `json:"charter" yaml:"charter"`
	DomainID  *string `json:"domain_id" yaml:"domain_id"`
	Kind      string  `json:"kind" yaml:"kind"`
	InvitedBy string  `json:"invited_by,omitempty" yaml:"invited_by"`
	// WorksFor is the seat a temporary visit does its work for.
	WorksFor string `json:"works_for,omitempty" yaml:"works_for"`
	// AlsoDomainIDs are the other domains the seat sits.
	AlsoDomainIDs []string `json:"also_domain_ids,omitempty" yaml:"also_domain_ids"`
	// Who sits it (GET /catalog/seats): the
	// thread (session), its harness and whether its mailbox is registered;
	// a temporary visit's start and end as the roster writes them.
	Name string `json:"name,omitempty" yaml:"name"`
	// Title is the seat's display name, in any language; the threads that sit
	// it are titled after it.
	Title   string `json:"title,omitempty" yaml:"title"`
	Session string `json:"session,omitempty" yaml:"session"`
	// Liaison is the thread that receives a seat's mail while no session
	// sits it (a placeholder seat another line builds for).
	Liaison string `json:"liaison,omitempty" yaml:"liaison"`
	Harness string `json:"harness,omitempty" yaml:"harness"`
	Mailbox string `json:"mailbox,omitempty" yaml:"mailbox"`
	Started string `json:"started,omitempty" yaml:"started"`
	Ended   string `json:"ended,omitempty" yaml:"ended"`
	// Job is what a temporary visit is for; it ends when the job is done.
	Job     string `json:"job,omitempty" yaml:"job"`
	Account string `json:"account,omitempty" yaml:"account"`
	RunKey  string `json:"run_key,omitempty" yaml:"run_key"`
	Note    string `json:"note,omitempty" yaml:"note"`
}

// seatCheck compares the roster with its charter pages and the domains
// (Crew's measure, 2026-11-21): every page has exactly one row naming it,
// every row's page is there; problems are a domain id the table does not
// have and a temporary seat with no invited_by.
func (s *Scanner) seatCheck(domains []contractDomain) ClassCheck {
	c := ClassCheck{Class: "seat", NotRegistered: []string{}, NotLive: []string{}, Problems: []string{}}
	raw, err := s.kept().Read(keptSeats)
	if err != nil || raw == nil {
		c.Note = "no scan has kept the seat roster yet"
		return c
	}
	var k keptSeatRoster
	if json.Unmarshal(raw, &k) != nil {
		c.Note = "the kept seat roster does not read"
		return c
	}
	known := map[string]bool{}
	for _, d := range domains {
		known[d.ID] = true
	}
	pages := map[string]bool{}
	for _, p := range k.Charters {
		pages[p] = true
	}
	rows := map[string]int{}
	for _, r := range k.Rows {
		if r.Charter != "" {
			rows[r.Charter]++
		}
		if r.Charter != "" && !pages[r.Charter] {
			c.NotLive = append(c.NotLive, r.ID+" ("+r.Charter+")")
		}
		if r.DomainID != nil && !known[*r.DomainID] {
			c.Problems = append(c.Problems, r.ID+": domain_id "+*r.DomainID+" is not a domain of the table")
		}
		if r.Kind == "temporary" && r.InvitedBy == "" {
			c.Problems = append(c.Problems, r.ID+": temporary with no invited_by")
		}
		c.Naming = append(c.Naming, namingProblems(r)...)
	}
	for _, p := range k.Charters {
		switch rows[p] {
		case 0:
			c.NotRegistered = append(c.NotRegistered, p)
		case 1:
		default:
			c.Problems = append(c.Problems, p+": named by "+strconv.Itoa(rows[p])+" rows")
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	sort.Strings(c.Problems)
	sort.Strings(c.Naming)
	c.Measured, c.Registered, c.Live = true, len(k.Rows), len(k.Charters)
	return c
}

const keptMCPTools = "mcp-tools"

// mcpToolCall finds a tool's registration in the MCP servers' TypeScript:
// reg('name', …), registerTool('name', …) or server.tool('name', …).
var mcpToolCall = regexp.MustCompile(`(?:\breg|registerTool|server\.tool)\(\s*'([a-z][a-z0-9_]*)'`)

type keptTools struct {
	Commit string            `json:"commit"`
	Tools  map[string]string `json:"tools"` // name -> server (mcp/<server>)
}

// keepMCPTools keeps the MCP tools the table repository's servers register
// (mcp/<server>/src, tests left out). A file not read keeps nothing: the
// tools in it would read as unregistered until the next round.
func (s *Scanner) keepMCPTools(t Tree) {
	k := keptTools{Commit: t.Commit, Tools: map[string]string{}}
	for _, f := range t.Files {
		parts := strings.Split(f, "/")
		if len(parts) < 4 || parts[0] != "mcp" || parts[2] != "src" || !strings.HasSuffix(f, ".ts") || strings.Contains(f, ".test.") {
			continue
		}
		raw, ok, err := t.Read(f)
		if err != nil {
			slog.Warn("catalog: mcp tools not kept, a file not read", "file", f, "err", err)
			return
		}
		if !ok {
			continue
		}
		for _, m := range mcpToolCall.FindAllSubmatch(raw, -1) {
			k.Tools[string(m[1])] = parts[1]
		}
	}
	if len(k.Tools) == 0 {
		return
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptMCPTools, out); err != nil {
			slog.Warn("catalog: keep mcp tools", "err", err)
		}
	}
}

// mcpToolCheck compares the registered tools with the domains' contracts
// (commands of kind mcp_tool).
func (s *Scanner) mcpToolCheck(domains []contractDomain) ClassCheck {
	c := ClassCheck{Class: "mcp-tool", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptMCPTools)
	if err != nil || raw == nil {
		c.Note = "no scan has kept the MCP servers' tools yet"
		return c
	}
	var k keptTools
	if json.Unmarshal(raw, &k) != nil {
		c.Note = "the kept MCP tools do not read"
		return c
	}
	live := map[string]string{}
	for name, server := range k.Tools {
		live[name] = server
	}
	outside := s.outsideTools()
	for name, repo := range outside {
		live[name] = repo
	}
	contract := map[string]bool{}
	for _, d := range domains {
		for _, cmd := range d.Contracts.Commands {
			if cmd.Kind == "mcp_tool" && cmd.Name != "" {
				contract[cmd.Name] = true
			}
		}
	}
	for name, server := range live {
		if !contract[name] {
			c.NotRegistered = append(c.NotRegistered, name+" ("+server+")")
		}
	}
	for name := range contract {
		if _, ok := live[name]; !ok {
			c.NotLive = append(c.NotLive, name)
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	c.Measured, c.Registered, c.Live = true, len(contract), len(live)
	if len(outside) > 0 {
		c.Note = strconv.Itoa(len(outside)) + " of the live tools are other repositories' (Python MCP servers)"
	}
	return c
}

const keptRules = "prometheus-rules"

// keptRuleGroups are the rule groups the PrometheusRule manifests under the
// index's directory for class prometheus-rule declare.
type keptRuleGroups struct {
	Repo   string              `json:"repo"`
	Commit string              `json:"commit"`
	Dir    string              `json:"dir"`
	Groups map[string]ruleFile `json:"groups"`
}

type ruleFile struct {
	File  string   `json:"file"`
	Rules []string `json:"rules"`
}

// keepRules keeps the manifests' rule groups when repo is the one the index
// names for class prometheus-rule.
func (s *Scanner) keepRules(repo string, t Tree) {
	srcRepo, dir, ok := s.classSource("prometheus-rule")
	if !ok || srcRepo != repo {
		return
	}
	dir = strings.TrimSuffix(dir, "/")
	k := keptRuleGroups{Repo: repo, Commit: t.Commit, Dir: dir, Groups: map[string]ruleFile{}}
	// Only what the directory's kustomization lists is declared to run
	// (2026-11-22, the metrics line: a file kept out of it on purpose, as
	// td-d2-postgres-rules.yaml waits on TD-134, is not a missing group).
	listed := map[string]bool{}
	if raw, ok, err := t.Read(dir + "/kustomization.yaml"); err == nil && ok {
		var kz struct {
			Resources []string `yaml:"resources"`
		}
		if yaml.Unmarshal(raw, &kz) == nil {
			for _, r := range kz.Resources {
				listed[path.Clean(dir+"/"+r)] = true
			}
		}
	}
	for _, f := range t.Files {
		if !strings.HasPrefix(f, dir+"/") || !(strings.HasSuffix(f, ".yaml") || strings.HasSuffix(f, ".yml")) {
			continue
		}
		if len(listed) > 0 && !listed[f] {
			continue
		}
		raw, found, err := t.Read(f)
		if err != nil || !found || !strings.Contains(string(raw), "PrometheusRule") {
			continue
		}
		dec := yaml.NewDecoder(strings.NewReader(string(raw)))
		for {
			var doc struct {
				Kind string `yaml:"kind"`
				Spec struct {
					Groups []struct {
						Name  string `yaml:"name"`
						Rules []struct {
							Alert  string `yaml:"alert"`
							Record string `yaml:"record"`
						} `yaml:"rules"`
					} `yaml:"groups"`
				} `yaml:"spec"`
			}
			if err := dec.Decode(&doc); err != nil {
				break
			}
			if doc.Kind != "PrometheusRule" {
				continue
			}
			for _, g := range doc.Spec.Groups {
				rf := ruleFile{File: f, Rules: []string{}}
				for _, r := range g.Rules {
					if r.Alert != "" {
						rf.Rules = append(rf.Rules, r.Alert)
					} else if r.Record != "" {
						rf.Rules = append(rf.Rules, r.Record)
					}
				}
				k.Groups[g.Name] = rf
			}
		}
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptRules, out); err != nil {
			slog.Warn("catalog: keep rules", "err", err)
		}
	}
}

// RuleGroup is one rule group Prometheus has loaded.
type RuleGroup struct {
	Name  string
	File  string
	Rules []string
}

// expectedRules are in the file names of rule groups no manifest here is to
// declare: the monitoring chart's own, and those the Finance app, whose
// repository is private, applies itself (m_01M9E38XPH). The operator names a
// file <namespace>-<PrometheusRule>-<uid>.
var expectedRules = []string{"/monitoring-kube-prometheus-stack-", "/monitoring-finance-"}

// ruleCheck compares the manifests' rule groups with the groups Prometheus
// has loaded: groups loaded but declared by no manifest here (a chart's
// defaults, which are expected, or a rule applied by hand), groups declared
// but not loaded.
func (s *Scanner) ruleCheck(ctx context.Context, loaded func(context.Context) ([]RuleGroup, bool)) ClassCheck {
	c := ClassCheck{Class: "prometheus-rule", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptRules)
	if err != nil || raw == nil {
		c.Note = "no scan has kept the rule manifests yet"
		return c
	}
	var k keptRuleGroups
	if json.Unmarshal(raw, &k) != nil {
		c.Note = "the kept rule manifests do not read"
		return c
	}
	if loaded == nil {
		c.Note = "this platform does not read Prometheus"
		return c
	}
	groups, ok := loaded(ctx)
	if !ok {
		c.Note = "Prometheus's rules could not be read"
		return c
	}
	live := map[string]bool{}
	for _, g := range groups {
		live[g.Name] = true
		if _, declared := k.Groups[g.Name]; declared {
			continue
		}
		if slices.ContainsFunc(expectedRules, func(in string) bool { return strings.Contains(g.File, in) }) {
			c.Expected = append(c.Expected, g.Name)
		} else {
			c.NotRegistered = append(c.NotRegistered, g.Name+" ("+strconv.Itoa(len(g.Rules))+" rules)")
		}
	}
	for name, rf := range k.Groups {
		if !live[name] {
			c.NotLive = append(c.NotLive, name+" ("+rf.File+")")
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	sort.Strings(c.Expected)
	c.Measured, c.Registered, c.Live = true, len(k.Groups), len(live)
	if n := len(c.Expected); n > 0 {
		c.Note = fmt.Sprintf("expected: %d groups the monitoring chart or the Finance app brings, declared by no manifest here", n)
	}
	return c
}

// A domain's self-description (LAW-10, 2026-11-22; format the map line's
// default with Station): a YAML file beside the code it describes, named
// by the domain row's "self" ("<repo>:<path>"), checked against that code
// by the domain's own test. Top level: about (one line), bring (what to
// bring to use it), refusals (what it says when it refuses, and what to
// do), must_answer (what it must answer when asked); other sections are
// kept as written. "What I am, what I open, how I am" come from the map.

// keptSelf is "self-<domain>".
func keptSelf(domain string) string { return "self-" + domain }

// SelfDescription is one domain's self-description as kept.
type SelfDescription struct {
	Source string         `json:"source"`
	Commit string         `json:"commit"`
	Doc    map[string]any `json:"doc"`
	Note   string         `json:"note,omitempty"`
}

// keepSelf keeps the self-descriptions whose source is in repo.
func (s *Scanner) keepSelf(repo string, t Tree) {
	k, ok := s.keptSections()
	if !ok {
		return
	}
	var rows []struct {
		ID   string `json:"id"`
		Self string `json:"self"`
	}
	if json.Unmarshal(k.Domains, &rows) != nil {
		return
	}
	for _, r := range rows {
		srcRepo, file, ok := strings.Cut(r.Self, ":")
		if !ok || srcRepo != repo || file == "" {
			continue
		}
		d := SelfDescription{Source: r.Self, Commit: t.Commit}
		raw, found, err := t.Read(file)
		switch {
		case err != nil || !found:
			d.Note = "the file the row names is not in " + repo + " at " + t.Commit
		default:
			if err := yaml.Unmarshal(raw, &d.Doc); err != nil {
				d.Note = "the file does not parse: " + err.Error()
				d.Doc = nil
			}
		}
		if out, err := json.Marshal(d); err == nil {
			if err := s.kept().Write(keptSelf(r.ID), out); err != nil {
				slog.Warn("catalog: keep self-description", "domain", r.ID, "err", err)
			}
		}
	}
}

// selfOf is the kept self-description of a domain (nil for none).
func (s *Scanner) selfOf(domain string) *SelfDescription {
	raw, err := s.kept().Read(keptSelf(domain))
	if err != nil || raw == nil {
		return nil
	}
	var d SelfDescription
	if json.Unmarshal(raw, &d) != nil {
		return nil
	}
	return &d
}

// selfTasks turns a self-description's bring, refusals and must_answer
// into tasks someone can find by words.
func selfTasks(d *SelfDescription) []Task {
	if d == nil || d.Doc == nil {
		return nil
	}
	var out []Task
	str := func(v any) string { s, _ := v.(string); return s }
	if items, ok := d.Doc["bring"].([]any); ok {
		for _, it := range items {
			if m, ok := it.(map[string]any); ok {
				out = append(out, Task{Task: str(m["what"]), Use: nonEmpty(str(m["command"]), str(m["get_from"])), Note: "bring " + str(m["id"])})
			}
		}
	}
	if items, ok := d.Doc["refusals"].([]any); ok {
		for _, it := range items {
			if m, ok := it.(map[string]any); ok {
				out = append(out, Task{Task: str(m["match"]), Use: nonEmpty(str(m["do"])), Note: "refusal, " + str(m["kind"])})
			}
		}
	}
	if items, ok := d.Doc["must_answer"].([]any); ok {
		for _, it := range items {
			if q := str(it); q != "" {
				out = append(out, Task{Task: q, Use: []string{}, Note: "must answer"})
			}
		}
	}
	return out
}

func nonEmpty(v ...string) []string {
	out := []string{}
	for _, s := range v {
		if strings.TrimSpace(s) != "" {
			out = append(out, s)
		}
	}
	return out
}

// eventCheck compares the event types the register declares (the bus's
// topics and the ledger's own types, as this binary carries them) with the
// types the ledger holds events of in the last seven days: types written
// that the register lacks, and declared types with no event in the window
// (silent, which may be rare rather than dead: expected, not a difference).
func eventCheck(ctx context.Context, seen func(context.Context) (map[string]int, bool)) ClassCheck {
	c := ClassCheck{Class: "event", NotRegistered: []string{}, NotLive: []string{}}
	declared := map[string]bool{}
	tenants, err := registry.Load()
	if err != nil {
		c.Note = "the bus register does not read: " + err.Error()
		return c
	}
	for _, tn := range tenants {
		for typ := range tn.Channels {
			declared[typ] = true
		}
	}
	if lts, err := registry.LedgerTypes(); err == nil {
		for _, lt := range lts {
			declared[lt.Type] = true
		}
	}
	if seen == nil {
		c.Note = "this platform does not read the ledger"
		return c
	}
	counts, ok := seen(ctx)
	if !ok {
		c.Note = "the ledger's event types could not be read"
		return c
	}
	for typ, n := range counts {
		if !declared[typ] {
			c.NotRegistered = append(c.NotRegistered, typ+" ("+strconv.Itoa(n)+" in 7 days)")
		}
	}
	for typ := range declared {
		if counts[typ] == 0 {
			c.Expected = append(c.Expected, typ)
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	sort.Strings(c.Expected)
	c.Measured, c.Registered, c.Live = true, len(declared), len(counts)
	c.Note = "live: types with an event in the ledger in the last 7 days; expected: registered types silent in that window"
	return c
}

const keptPlaces = "places"

// keptPlaceRegistries are the namespaces the table repository's cluster and
// environment registries name.
type keptPlaceRegistries struct {
	Commit       string            `json:"commit"`
	Clusters     []string          `json:"clusters"`
	ClusterNS    map[string]string `json:"cluster_namespaces"`     // namespace -> cluster id
	Environments map[string]string `json:"environment_namespaces"` // environment id -> namespace ("" for none)
}

// keepPlaces keeps the namespaces config/clusters.yaml and
// config/environments.yaml name.
func (s *Scanner) keepPlaces(t Tree) {
	k := keptPlaceRegistries{Commit: t.Commit, ClusterNS: map[string]string{}, Environments: map[string]string{}}
	if raw, ok, err := t.Read("config/clusters.yaml"); err == nil && ok {
		var doc struct {
			Clusters []struct {
				ID         string   `yaml:"id"`
				Namespaces []string `yaml:"bifrost_namespaces"`
				// Others are namespaces the cluster has that are not
				// Bifrost's (the system's, an operator's, a tenant's):
				// registered so the map knows them, kept apart so the
				// Bifrost list stays what it filters (Foundation 11-22).
				Others []string `yaml:"other_namespaces"`
			} `yaml:"clusters"`
		}
		if yaml.Unmarshal(raw, &doc) == nil {
			for _, c := range doc.Clusters {
				k.Clusters = append(k.Clusters, c.ID)
				for _, ns := range append(append([]string{}, c.Namespaces...), c.Others...) {
					k.ClusterNS[ns] = c.ID
				}
			}
		}
	}
	if raw, ok, err := t.Read("config/environments.yaml"); err == nil && ok {
		var doc struct {
			Environments []struct {
				ID        string `yaml:"id"`
				Namespace string `yaml:"namespace"`
			} `yaml:"environments"`
		}
		if yaml.Unmarshal(raw, &doc) == nil {
			for _, e := range doc.Environments {
				k.Environments[e.ID] = e.Namespace
			}
		}
	}
	if len(k.Clusters) == 0 && len(k.Environments) == 0 {
		return
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptPlaces, out); err != nil {
			slog.Warn("catalog: keep places", "err", err)
		}
	}
}

// placeChecks compares the cluster registry's namespaces and the
// environments' namespaces with the namespaces the cluster has.
func (s *Scanner) placeChecks(ctx context.Context, namespaces func(context.Context) ([]string, bool)) []ClassCheck {
	cl := ClassCheck{Class: "cluster", NotRegistered: []string{}, NotLive: []string{}}
	env := ClassCheck{Class: "environment", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptPlaces)
	var k keptPlaceRegistries
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		cl.Note, env.Note = "no scan has kept the cluster and environment registries yet", "no scan has kept the cluster and environment registries yet"
		return []ClassCheck{cl, env}
	}
	if namespaces == nil {
		cl.Note, env.Note = "this platform does not read a cluster", "this platform does not read a cluster"
		return []ClassCheck{cl, env}
	}
	live, ok := namespaces(ctx)
	if !ok {
		cl.Note, env.Note = "the cluster's namespaces could not be read", "the cluster's namespaces could not be read"
		return []ClassCheck{cl, env}
	}
	has := map[string]bool{}
	for _, ns := range live {
		has[ns] = true
		if _, in := k.ClusterNS[ns]; !in {
			cl.NotRegistered = append(cl.NotRegistered, ns)
		}
	}
	for ns, id := range k.ClusterNS {
		if !has[ns] {
			cl.NotLive = append(cl.NotLive, ns+" ("+id+")")
		}
	}
	cl.Measured, cl.Registered, cl.Live = true, len(k.ClusterNS), len(live)
	cl.Note = "namespaces: registered are the clusters' bifrost_namespaces and other_namespaces"
	envWithNS := 0
	for id, ns := range k.Environments {
		if ns == "" {
			continue
		}
		envWithNS++
		if !has[ns] {
			env.NotLive = append(env.NotLive, id+" ("+ns+")")
		}
	}
	env.Measured, env.Registered, env.Live = true, envWithNS, envWithNS-len(env.NotLive)
	env.Note = "environments that name a namespace, against the cluster's namespaces; an environment with no namespace (a thin client) is not compared"
	for _, c := range []*ClassCheck{&cl, &env} {
		sort.Strings(c.NotRegistered)
		sort.Strings(c.NotLive)
	}
	return []ClassCheck{cl, env}
}

const keptReleaseTargets = "running-images"

// keepReleaseTargets keeps the deployments config/running-images.yaml lists
// per lane and environment ("<namespace>/<name>" -> "<lane> <env>").
func (s *Scanner) keepReleaseTargets(t Tree) {
	raw, ok, err := t.Read("config/running-images.yaml")
	if err != nil || !ok {
		return
	}
	var doc struct {
		Lanes []struct {
			Lane string `yaml:"lane"`
			Envs []struct {
				Env         string `yaml:"env"`
				Deployments []struct {
					Namespace string `yaml:"namespace"`
					Name      string `yaml:"name"`
				} `yaml:"deployments"`
			} `yaml:"envs"`
		} `yaml:"lanes"`
	}
	if yaml.Unmarshal(raw, &doc) != nil {
		return
	}
	k := map[string]string{}
	for _, l := range doc.Lanes {
		for _, e := range l.Envs {
			for _, d := range e.Deployments {
				k[d.Namespace+"/"+d.Name] = l.Lane + " " + e.Env
			}
		}
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptReleaseTargets, out); err != nil {
			slog.Warn("catalog: keep running images", "err", err)
		}
	}
}

// releaseTargetCheck compares the listed deployments with the deployments
// the cluster scan saw (its pool's covered workloads).
func (s *Scanner) releaseTargetCheck() ClassCheck {
	c := ClassCheck{Class: "running-image", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptReleaseTargets)
	var listed map[string]string
	if err != nil || raw == nil || json.Unmarshal(raw, &listed) != nil {
		c.Note = "no scan has kept config/running-images.yaml yet"
		return c
	}
	p, _ := s.Last(ClusterRepo)
	if p == nil || !p.Measured {
		c.Note = "the cluster has not been scanned"
		return c
	}
	seen := map[string]bool{}
	for _, w := range p.Covered {
		if w.Kind == "deployment" {
			seen[w.Path] = true
		}
	}
	for _, e := range p.Entries { // off-map workloads are workloads too
		seen[e.Path] = true
	}
	for d, where := range listed {
		if !seen[d] {
			c.NotLive = append(c.NotLive, d+" ("+where+")")
		}
	}
	sort.Strings(c.NotLive)
	c.Measured, c.Registered, c.Live = true, len(listed), len(listed)-len(c.NotLive)
	c.Note = "the deployments each release lane lists, against the deployments the cluster scan saw; the file lists no images, so which image runs is not compared"
	return c
}

const keptActions = "actions"

// keepActions keeps the action ids config/actions-catalog.json lists.
func (s *Scanner) keepActions(t Tree) {
	raw, ok, err := t.Read("config/actions-catalog.json")
	if err != nil || !ok {
		return
	}
	var doc struct {
		Actions []string `json:"actions"`
	}
	if json.Unmarshal(raw, &doc) != nil {
		return
	}
	if out, err := json.Marshal(doc.Actions); err == nil {
		if err := s.kept().Write(keptActions, out); err != nil {
			slog.Warn("catalog: keep actions", "err", err)
		}
	}
}

// actionCheck compares the catalog file on main with the actions the
// running platform serves: listed but not served (main ahead of what is
// deployed, or a file that drifted), served but not listed.
func (s *Scanner) actionCheck(running func() []string) ClassCheck {
	c := ClassCheck{Class: "action", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptActions)
	var listed []string
	if err != nil || raw == nil || json.Unmarshal(raw, &listed) != nil {
		c.Note = "no scan has kept config/actions-catalog.json yet"
		return c
	}
	if running == nil {
		c.Note = "this process does not know the platform's actions"
		return c
	}
	live := map[string]bool{}
	for _, id := range running() {
		live[id] = true
	}
	inFile := map[string]bool{}
	for _, id := range listed {
		inFile[id] = true
		if !live[id] {
			c.NotLive = append(c.NotLive, id)
		}
	}
	for id := range live {
		if !inFile[id] {
			c.NotRegistered = append(c.NotRegistered, id)
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	c.Measured, c.Registered, c.Live = true, len(listed), len(live)
	c.Note = "the actions the catalog file on main lists, against the actions this running platform serves"
	return c
}

// domainCheck compares the table's domains with the seats that sit them
// (the seat roster's domain ids): a domain no seat sits.
func (s *Scanner) domainCheck(domains []contractDomain) ClassCheck {
	c := ClassCheck{Class: "domain", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptSeats)
	var k keptSeatRoster
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		c.Note = "no scan has kept the seat roster yet"
		return c
	}
	sat := map[string]bool{}
	for _, r := range k.Rows {
		if r.Kind == "temporary" {
			continue
		}
		if r.DomainID != nil {
			sat[*r.DomainID] = true
		}
		for _, d := range r.AlsoDomainIDs {
			sat[d] = true
		}
	}
	c.Problems = []string{}
	for _, d := range domains {
		if !sat[d.ID] && d.NoSeat == "" {
			c.NotLive = append(c.NotLive, d.ID)
		}
		if d.opensNothing() {
			c.Problems = append(c.Problems, d.ID+": its contract names nothing it opens (no route, event, stream, command, shared storage, Go surface or package export)")
		}
	}
	sort.Strings(c.NotLive)
	sort.Strings(c.Problems)
	c.Measured, c.Registered, c.Live = true, len(domains), len(domains)-len(c.NotLive)
	c.Note = "the table's domains, against the seats the roster says sit them; not live is a domain no owner seat sits (domain_id or also_domain_ids), unless its row says no_seat by decision; a problem is a domain whose contract names nothing it opens, so what it gives the others is unperceived"
	return c
}

const keptReleaseRules = "release-rules"

// keptReleaseRuleSet is the release rules' matches: the pipelines named by
// match.pipeline and the run name prefixes named by match.name_prefix, in
// the namespace the rules read.
type keptReleaseRuleSet struct {
	Namespace string   `json:"namespace"`
	Pipelines []string `json:"pipelines"`
	Prefixes  []string `json:"prefixes"`
}

// ReleasePipelinePrefix names the Pipelines that deliver: each should be
// matched by a release rule, or its runs record no release.
const ReleasePipelinePrefix = "bifrost-deliver-"

// keepReleaseRules keeps the release rules' matches when repo holds the
// index's class release-rule.
func (s *Scanner) keepReleaseRules(repo string, t Tree) {
	src, file, ok := s.classSource("release-rule")
	if !ok || src != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil || !found {
		return
	}
	var doc struct {
		Namespace string `yaml:"namespace"`
		Rules     []struct {
			Match struct {
				Pipeline   string `yaml:"pipeline"`
				NamePrefix string `yaml:"name_prefix"`
			} `yaml:"match"`
		} `yaml:"rules"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		slog.Warn("catalog: release rules", "err", err)
		return
	}
	k := keptReleaseRuleSet{Namespace: doc.Namespace, Pipelines: []string{}, Prefixes: []string{}}
	for _, r := range doc.Rules {
		if r.Match.Pipeline != "" {
			k.Pipelines = append(k.Pipelines, r.Match.Pipeline)
		}
		if r.Match.NamePrefix != "" {
			k.Prefixes = append(k.Prefixes, r.Match.NamePrefix)
		}
	}
	if out, err := json.Marshal(k); err == nil {
		_ = s.kept().Write(keptReleaseRules, out)
	}
}

// releaseRuleCheck compares the release rules with the Pipelines the cluster
// has in the rules' namespace: a rule's pipeline the cluster has not (not
// live), a delivering Pipeline (ReleasePipelinePrefix) no rule names (not
// registered: its runs record no release). Name prefixes match inline runs,
// which have no Pipeline object, and are not compared.
func (s *Scanner) releaseRuleCheck(ctx context.Context, pipelines func(context.Context, string) ([]string, bool)) ClassCheck {
	c := ClassCheck{Class: "release-rule", NotRegistered: []string{}, NotLive: []string{}}
	raw, err := s.kept().Read(keptReleaseRules)
	var k keptReleaseRuleSet
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		c.Note = "no scan has kept the release rules yet"
		return c
	}
	if pipelines == nil {
		c.Note = "this platform does not read the cluster's Pipelines"
		return c
	}
	live, ok := pipelines(ctx, k.Namespace)
	if !ok {
		c.Note = "the cluster's Pipelines in " + k.Namespace + " could not be read"
		return c
	}
	have := map[string]bool{}
	for _, p := range live {
		have[p] = true
	}
	named := map[string]bool{}
	for _, p := range k.Pipelines {
		named[p] = true
		if !have[p] {
			c.NotLive = append(c.NotLive, p)
		}
	}
	for _, p := range live {
		if strings.HasPrefix(p, ReleasePipelinePrefix) && !named[p] {
			c.NotRegistered = append(c.NotRegistered, p)
		}
	}
	sort.Strings(c.NotLive)
	sort.Strings(c.NotRegistered)
	c.Measured, c.Registered, c.Live = true, len(k.Pipelines), len(k.Pipelines)-len(c.NotLive)
	c.Note = fmt.Sprintf("the rules' match.pipeline against the cluster's Pipelines in %s (%d); not registered are the %s* Pipelines no rule names; the %d name_prefix rules match inline runs and are not compared", k.Namespace, len(live), ReleasePipelinePrefix, len(k.Prefixes))
	return c
}

// latinLetter finds an English letter in a display name.
var latinLetter = regexp.MustCompile(`[A-Za-z]`)

// namingProblems are a sitting row's breaks of the map line's naming rule
// (charter 0-2-catalog section 7, ISSUE-51), each prefixed "naming:": a
// department (owner, contract, outside) has an English title; a task
// (temporary) names the seat it works for and has an end or a job, so it
// reads as one-off. Measured only; nothing is refused.
func namingProblems(r seatRow) []string {
	if r.Ended != "" {
		return nil
	}
	var out []string
	switch r.Kind {
	case "owner", "contract", "outside":
		if !latinLetter.MatchString(r.Title) {
			out = append(out, "naming: "+r.ID+": a department with no English title")
		}
	case "temporary":
		if r.WorksFor == "" {
			out = append(out, "naming: "+r.ID+": a task with no works_for")
		}
		if r.Job == "" {
			out = append(out, "naming: "+r.ID+": a task with neither ended nor job")
		}
	}
	return out
}
