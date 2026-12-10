package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"reflect"
	"sort"
	"strings"
	"time"
)

// The status column (segment 4, 2026-11-20; plan section 6, after
// Kubernetes: the definition is written by people, the status by the
// machine). Every domain has four lights, each good, problem, bad or
// unknown; what cannot be measured is unknown, never good. A domain's
// overall light is its worst. The workers compute it after each scan round
// and keep it; GET /catalog/status reads what was kept.

// Light values.
const (
	Good    = "good"
	Problem = "problem"
	Bad     = "bad"
	Unknown = "unknown"
	// Nothing is a light with nothing to judge, for good: it takes no part
	// in the overall. Unknown is one that should have been read and was not.
	Nothing = "nothing"
)

// MinRequests is the floor under which the interfaces light says too few
// samples rather than judge.
const MinRequests = 20

// problemShare is the share of 5xx that makes a domain, or one route of
// MinRequests, a problem.
const problemShare = 0.05

// Health is one workload's replicas as the cluster scan read them. Judged is
// false for a kind with no replicas to count (a CronJob).
type Health struct {
	Desired int  `json:"desired"`
	Ready   int  `json:"ready"`
	Judged  bool `json:"judged"`
	// Away are replicas left out of Desired: a DaemonSet's on an on-demand
	// node that is switched off.
	Away int `json:"away,omitempty"`
	// Rolling is a Deployment whose release is under way: short of replicas
	// because it is being replaced. Kubernetes ends it at the Deployment's
	// progress deadline, so a release that hangs stops being one.
	Rolling bool `json:"rolling,omitempty"`
	// Settling is a workload short of replicas for less than settleFor, or
	// Rolling: a light says it and does not count it yet.
	Settling bool `json:"settling,omitempty"`
}

// RouteCount is the requests one route answered in the window and how many
// of them were 5xx.
type RouteCount struct {
	Total  float64 `json:"total"`
	Errors float64 `json:"errors"`
}

// Edge is one domain importing another's packages; WrongWay as the domain
// graph says.
type Edge struct {
	From     string
	To       string
	Imports  int
	WrongWay bool
	// ToBase is an edge into the domain every other stands on (the table's
	// default): that way is the right way, and no contract is asked of it.
	ToBase bool
	// Pairs are the imports, importing package then imported package.
	Pairs [][2]string
}

// Reference is the imports of one domain's packages from another's, and how
// many of them the imported domain's contract registers (2026-11-21, the
// chief of staff's acceptance of "perceive first", item 4: City shows the
// cross-domain references that happen without being registered, who to
// whom). It counts by package: a pair (importing package, imported package)
// is registered when the imported domain's go_surface names an item of that
// package with the importing package among its users. Counting by name
// takes the type checker, which only the CI tool runs.
//
// Kind "import" counts Go imports (2026-11-21, Foundation's ask: production
// and test apart). Imports is ProdImports, kept for the readers that read it;
// registered, unregistered and wrong_way judge the production imports only.
// Kind "event" counts the event types the From domain publishes that the To
// domain consumes (Events), from the bus registry.
type Reference struct {
	Kind         string `json:"kind"`
	From         string `json:"from"`
	To           string `json:"to"`
	Imports      int    `json:"imports"`
	ProdImports  int    `json:"prod_imports"`
	TestImports  int    `json:"test_imports"`
	Events       int    `json:"events"`
	Registered   int    `json:"registered"`
	Unregistered int    `json:"unregistered"`
	WrongWay     bool   `json:"wrong_way"`
	// UnregisteredPairs names the unregistered production imports,
	// "<importing package> -> <imported package>", sorted: one go_surface
	// item of the imported package with the importing package among its
	// users registers a pair.
	UnregisteredPairs []string `json:"unregistered_pairs,omitempty"`
}

// StatusInputs are what the status reads besides the scan's own keeping. A
// nil function leaves its light unknown.
type StatusInputs struct {
	// Health is the workloads' replicas, keyed "<namespace>/<name>".
	Health func() map[string]Health
	// Requests answers routes (chi patterns) with their counts over window.
	Requests func(ctx context.Context, routes []string, window time.Duration) (map[string]RouteCount, error)
	// Windows are read shortest first; a domain with fewer than MinRequests
	// in one is judged on the next (2026-11-20: on PROD, lineage had 1
	// request in an hour and about 570 in a day).
	Windows []time.Duration
	// Hosts are the workloads ("<namespace>/<name>") that run this
	// platform's own binaries. A domain with no workload of its own whose Go
	// packages are in the table's repository runs inside them, and its alive
	// light reads them.
	Hosts []string
	// Boundary is the domain graph of the repository whose table names the
	// domains: its edges, and false when it was not measured.
	Boundary func(ctx context.Context, repo string) ([]Edge, bool, error)
	// Uses is the packages of the same repository with their imports and
	// test imports, and the bus's events: false when not measured.
	Uses func(ctx context.Context, repo string) (Uses, bool, error)
	// ClusterNodes is the cluster's nodes, internal IP to name; false when
	// the list could not be read.
	ClusterNodes func(ctx context.Context) (map[string]string, bool)
	// RuleGroups is the rule groups Prometheus has loaded; false when not
	// read.
	RuleGroups func(ctx context.Context) ([]RuleGroup, bool)
	// EventTypes is how many events of each type the ledger holds from the
	// last seven days; false when not read.
	EventTypes func(ctx context.Context) (map[string]int, bool)
	// Pipelines is the names of the cluster's Tekton Pipelines in a
	// namespace; false when not read.
	Pipelines func(ctx context.Context, namespace string) ([]string, bool)
	// TradeRoutes probes the Trade API's registered domains on the gateway
	// in every environment (the connectivity matrix's probe); nil: not
	// probed here.
	TradeRoutes func(ctx context.Context) ([]TradeRouteProbe, bool)
	// Namespaces is the cluster's namespaces; false when not read.
	Namespaces func(ctx context.Context) ([]string, bool)
	// Actions is the ids of the actions this platform serves.
	Actions func() []string
	// LawCodes are the laws in force (LAW-k, CORE-k); false when not read.
	LawCodes func(ctx context.Context) (map[string]bool, bool)
	// LawClauses are the clauses of the laws in force; false when not read.
	LawClauses func(ctx context.Context) ([]LawClause, bool)
	// HarnessSkills are the skills the hosts' Claude heartbeats report (the
	// union over the current hook sets); false when none reports them. The
	// skill check compares them with main's (skills_check.go).
	HarnessSkills func(ctx context.Context) ([]string, bool)
	// Sessions are the thread list's (WorkforceInputs.Sessions).
	Sessions func(ctx context.Context) (map[string][]SessionRef, error)
}

// Light is one light of one domain.
type Light struct {
	Value string `json:"value"`
	// Why says, in numbers, what the value was read from.
	Why string `json:"why"`
}

// DomainStatus is one domain's lights.
type DomainStatus struct {
	ID string `json:"id"`
	// Name and Tier are the ownership table's (domains[].name, .tier): City
	// names and orders its districts by them (2026-11-21, City ask).
	Name       string `json:"name"`
	Tier       int    `json:"tier"`
	Overall    string `json:"overall"`
	Alive      Light  `json:"alive"`
	Interfaces Light  `json:"interfaces"`
	Boundary   Light  `json:"boundary"`
	Fresh      Light  `json:"fresh"`
	// Stale is set when the route answers: the kept status is older than
	// Status.FreshWithinSeconds, so these lights describe a past round.
	Stale bool `json:"stale"`
}

// Status is the answer of GET /catalog/status.
type Status struct {
	Version int       `json:"version"`
	At      time.Time `json:"at"`
	// FreshWithinSeconds is how old this answer may be and still count as
	// fresh: three scan rounds. Stale is set when the route answers, from
	// At and this threshold.
	FreshWithinSeconds int            `json:"fresh_within_seconds"`
	Stale              bool           `json:"stale"`
	Commit             string         `json:"commit"`
	Domains            []DomainStatus `json:"domains"`
	// Inventory is the equation of every repository the last round scanned
	// and of the cluster: total = on map + off map, gap 0 (2026-11-20,
	// perceive first). A gap that is not 0 turns every fresh light bad.
	Inventory []RepoCount `json:"inventory"`
	// Parts is each domain's blocks with their files and workloads, for the
	// domains whose table row names parts (m_01M9DZTFRH).
	Parts []DomainPart `json:"parts"`
	// OffMapByDomain counts the pool's entries by the domain a review claims
	// them for; "unclaimed" have none (no review, or delete or unknown).
	OffMapByDomain map[string]int `json:"off_map_by_domain"`
	// References are the imports between the domains above the base, who to
	// whom, registered or not (Reference); nil when the domain graph was
	// not measured. ToBase counts the imports of the base, which ask no
	// contract.
	References []Reference `json:"references"`
	ToBase     int         `json:"references_to_base"`
	// Checks are the classes compared with the running system beyond the
	// trees (ClassCheck): what each registry misses and what it holds that
	// is not there.
	Checks []ClassCheck `json:"checks"`
	// AgentServices counts each domain's MCP tools and skills (agent_services.go).
	AgentServices *AgentServices `json:"agent_services,omitempty"`
	// Shape is each domain's size and cohesion and the map line's verdict
	// on it (shape.go).
	Shape *Shape `json:"shape,omitempty"`
	// Daily are the kept days, oldest first (DailyPoint): the readings the
	// plan's completion criteria ask to hold from day to day.
	Daily []DailyPoint `json:"daily"`
	// Progress are the kept days' scores of the map's cards, oldest first
	// (progress.go), a small part to ask for alone.
	Progress []ProgressPoint `json:"progress"`
	// Criteria are the plan's completion criteria for the map as numbers
	// (Criteria).
	Criteria *Criteria `json:"criteria,omitempty"`
	// Walls are the enforcement points with their declarations, Policies
	// the standards declared in code (walls.go).
	Walls    *WallsReading `json:"walls,omitempty"`
	Policies *WallsReading `json:"policies,omitempty"`
	// Homes is what the repositories' main holds by class (homes.go).
	Homes *HomesReading `json:"homes,omitempty"`
	// Claims is how clearly each file is claimed (claims.go).
	Claims *ClaimsReading `json:"claims,omitempty"`
	// LawsLanding is where each clause of the laws lands (landing.go).
	LawsLanding *LandingReading `json:"laws_landing,omitempty"`
	Note        string          `json:"note,omitempty"`
	// Round is the scan round this status was computed after (Round); nil
	// when it was computed outside a round.
	Round *Round `json:"round,omitempty"`
}

// RepoCount is one repository's (or the cluster's) equation.
type RepoCount struct {
	Repo     string `json:"repo"`
	Commit   string `json:"commit"`
	Measured bool   `json:"measured"`
	Whole    bool   `json:"whole,omitempty"`
	Total    int    `json:"total"`
	OnMap    int    `json:"on_map"`
	OffMap   int    `json:"off_map"`
	Gap      int    `json:"gap"`
	Entries  int    `json:"entries"`
	// StaleRows counts the rows that cover nothing (Pool.StaleRows).
	StaleRows int `json:"stale_rows"`
	// RootGroupOnly counts the front end's directories only its root group
	// covers (Pool.RootGroupOnly).
	RootGroupOnly int `json:"root_group_only"`
}

// keptRepos is the repositories the last round scanned.
const keptRepos = "repos"

// inventory reads the kept pools of the last round's repositories (the
// table's repository and the cluster when no round was kept).
func (s *Scanner) inventory(tableRepo string) ([]RepoCount, map[string]int) {
	var repos []string
	if raw, err := s.kept().Read(keptRepos); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &repos)
	}
	if len(repos) == 0 {
		repos = []string{tableRepo, ClusterRepo}
	}
	out, by := []RepoCount{}, map[string]int{}
	for _, r := range repos {
		p, _ := s.Last(r)
		if p == nil {
			out = append(out, RepoCount{Repo: r})
			continue
		}
		out = append(out, RepoCount{Repo: r, Commit: p.Commit, Measured: p.Measured, Whole: p.Whole,
			Total: p.Total, OnMap: p.OnMap, OffMap: p.OffMap, Gap: p.Gap, Entries: len(p.Entries), StaleRows: len(p.StaleRows), RootGroupOnly: len(p.RootGroupOnly)})
		for _, e := range p.Entries {
			d := "unclaimed"
			if e.Review != nil && e.Review.Verdict == VerdictClaim && e.Review.Domain != "" {
				d = e.Review.Domain
			}
			by[d]++
		}
	}
	return out, by
}

const keptStatus = "status"

type contractDomain struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Tier int    `json:"tier"`
	// NoSeat says why no agent seat sits the domain by decision (the
	// Owner's domain); the domain check does not ask it a seat.
	NoSeat string `json:"no_seat"`
	// Parts names the blocks inside a domain that stays one domain (the
	// payload): the repositories and the workload rows of each (DomainPart).
	Parts []domainPartRow `json:"parts"`
	// Buildings are the domain's named parts, each a list of path prefixes
	// (the shape groups its packages by them).
	Buildings []struct {
		ID    string   `json:"id"`
		Paths []string `json:"paths"`
	} `json:"buildings"`
	Contracts struct {
		RequestResponse []struct {
			Method string `json:"method"`
			Path   string `json:"path"`
		} `json:"request_response"`
		GoSurface []struct {
			Name  string   `json:"name"`
			Users []string `json:"users"`
		} `json:"go_surface"`
		Commands []struct {
			Kind string `json:"kind"`
			Name string `json:"name"`
		} `json:"commands"`
		Events        []json.RawMessage `json:"events"`
		EventStreams  []json.RawMessage `json:"event_streams"`
		SharedStorage []json.RawMessage `json:"shared_storage"`
		// PackageExports are the entry points of a package another
		// repository installs (an npm package's exports): {package, repo,
		// entries, users}.
		PackageExports []json.RawMessage `json:"package_exports"`
	} `json:"contracts"`
}

// opensNothing is a domain whose contract names none of the five forms
// (request_response, events, event_streams, commands, shared_storage), no Go
// surface and no package exports: what it opens to the others is not
// perceived (LAW-10).
func (d contractDomain) opensNothing() bool {
	c := d.Contracts
	return len(c.RequestResponse) == 0 && len(c.GoSurface) == 0 && len(c.Commands) == 0 &&
		len(c.Events) == 0 && len(c.EventStreams) == 0 && len(c.SharedStorage) == 0 && len(c.PackageExports) == 0
}

// ComputeStatus reads the kept table, pools and owners, and in.
func (s *Scanner) ComputeStatus(ctx context.Context, in StatusInputs) Status {
	now := s.now()
	st := Status{Version: Version, At: now, FreshWithinSeconds: FreshWithinSeconds, Domains: []DomainStatus{}}
	s.roundMu.Lock()
	st.Round = s.round
	s.roundMu.Unlock()
	k, ok := s.keptSections()
	var domains []contractDomain
	if ok {
		_ = json.Unmarshal(k.Domains, &domains)
	}
	if len(domains) == 0 {
		st.Note = "no scanned table names its domains yet"
		return st
	}
	st.Commit = k.Commit
	fresh := s.freshLight(k.Repo, now)
	st.Inventory, st.OffMapByDomain = s.inventory(k.Repo)
	for _, c := range st.Inventory {
		if c.Measured && c.Gap != 0 {
			fresh.Value = Bad
			fresh.Why = joinWhy([]string{fresh.Why, fmt.Sprintf("%s: the equation is off by %d (total %d, on map %d, off map %d): the scan misses or double-counts", c.Repo, c.Gap, c.Total, c.OnMap, c.OffMap)})
		}
	}
	var uses *Uses
	if in.Uses != nil {
		if u, ok, err := in.Uses(ctx, k.Repo); ok && err == nil {
			uses = &u
		}
	}
	if in.Boundary != nil {
		// one read of the graph for the boundary lights and the references
		edges, measured, err := in.Boundary(ctx, k.Repo)
		in.Boundary = func(context.Context, string) ([]Edge, bool, error) { return edges, measured, err }
		if measured {
			st.References, st.ToBase = references(edges, domains, uses)
		}
	}
	var slices []CapSlice
	if len(k.LineSlices) > 0 {
		_ = json.Unmarshal(k.LineSlices, &slices)
	}
	st.Parts = domainParts(domains, st.Inventory, s.workloadKeysOf(in))
	st.Shape = domainShapes(domains, uses, s.workloadsByDomain(in), slices)
	st.Checks = []ClassCheck{s.nodeCheck(ctx, in.ClusterNodes), s.seatCheck(domains), s.mcpToolCheck(domains), s.ruleCheck(ctx, in.RuleGroups), eventCheck(ctx, in.EventTypes)}
	st.Checks = append(st.Checks, s.placeChecks(ctx, in.Namespaces)...)
	st.Checks = append(st.Checks, s.releaseTargetCheck(), s.releaseRuleCheck(ctx, in.Pipelines), s.tradeDomainCheck(ctx, in.TradeRoutes), s.actionCheck(in.Actions), s.domainCheck(domains), s.repositoryCheck(domains))
	st.Checks = append(st.Checks, s.uiChecks()...)
	st.Checks = append(st.Checks, s.skillCheck(ctx, in), s.sessionCheck(ctx, in))
	st.AgentServices = s.agentServices(domains)
	alive := s.aliveLights(k.Repo, domains, in)
	ifaces := interfaceLights(ctx, domains, in)
	bound := boundaryLights(ctx, k.Repo, domains, in)
	noteUnregistered(bound, st.References)
	for _, d := range domains {
		ds := DomainStatus{ID: d.ID, Name: d.Name, Tier: d.Tier, Alive: alive[d.ID], Interfaces: ifaces[d.ID], Boundary: bound[d.ID], Fresh: fresh}
		ds.Overall = worst(ds.Alive.Value, ds.Interfaces.Value, ds.Boundary.Value, ds.Fresh.Value)
		st.Domains = append(st.Domains, ds)
	}
	return st
}

// worst orders bad, problem, unknown, good.
func worst(vs ...string) string {
	rank := map[string]int{Good: 0, Unknown: 1, Problem: 2, Bad: 3}
	out := Good
	for _, v := range vs {
		if rank[v] > rank[out] {
			out = v
		}
	}
	return out
}

// FreshWithin is how old a scan or a kept status may be and still count as
// fresh: three rounds.
const FreshWithin = 3 * Every

// FreshWithinSeconds is FreshWithin in seconds, as the status carries it.
const FreshWithinSeconds = int(FreshWithin / time.Second)

// freshLight: the table's repository and the cluster were scanned, measured,
// within three rounds.
func (s *Scanner) freshLight(repo string, now time.Time) Light {
	var parts []string
	value := Good
	for _, r := range []string{repo, ClusterRepo} {
		p, _ := s.Last(r)
		switch {
		case p == nil:
			return Light{Value: Unknown, Why: r + " not scanned yet"}
		case !p.Measured:
			value = worst(value, Bad)
			parts = append(parts, fmt.Sprintf("%s: last scan not measured (%s)", r, p.Note))
		default:
			age := now.Sub(p.ScannedAt)
			if age > FreshWithin {
				value = worst(value, Problem)
			}
			parts = append(parts, fmt.Sprintf("%s: scanned %d min ago at %.8s", r, int(age.Minutes()), p.Commit))
		}
	}
	return Light{Value: value, Why: joinWhy(parts)}
}

// workloadsByDomain counts the cluster workloads the map places in one
// domain; nil when the workloads are not read on this platform.
func (s *Scanner) workloadsByDomain(in StatusInputs) map[string]int {
	if in.Health == nil {
		return nil
	}
	owners, _ := s.lastOwners(ClusterRepo)
	out := map[string]int{}
	for key := range in.Health() {
		if o := OwnerOf(owners, nil, key); o.Perceived && len(o.Domains) == 1 {
			out[o.Domains[0]]++
		}
	}
	return out
}

func (s *Scanner) aliveLights(repo string, domains []contractDomain, in StatusInputs) map[string]Light {
	out := map[string]Light{}
	if in.Health == nil {
		for _, d := range domains {
			out[d.ID] = Light{Value: Unknown, Why: "the cluster's workloads are not read on this platform"}
		}
		return out
	}
	owners, _ := s.lastOwners(ClusterRepo)
	type tally struct {
		judged, down, degraded, cron int
		away                         int
		settling                     []string // like short, not counted yet
		short                        []string // "key ready/desired" of each down or degraded workload
	}
	t := map[string]*tally{}
	health := s.settling(in.Health())
	for key, h := range health {
		o := OwnerOf(owners, nil, key)
		if !o.Perceived || len(o.Domains) != 1 {
			continue
		}
		c := t[o.Domains[0]]
		if c == nil {
			c = &tally{}
			t[o.Domains[0]] = c
		}
		if !h.Judged {
			c.cron++
			continue
		}
		if h.Desired == 0 {
			continue // scaled to zero on purpose (the daemon under D10)
		}
		c.judged++
		c.away += h.Away
		if h.Settling {
			c.settling = append(c.settling, fmt.Sprintf("%s %d/%d", key, h.Ready, h.Desired))
			continue
		}
		switch {
		case h.Ready == 0:
			c.down++
		case h.Ready < h.Desired:
			c.degraded++
		}
		if h.Ready < h.Desired {
			c.short = append(c.short, fmt.Sprintf("%s %d/%d", key, h.Ready, h.Desired))
		}
	}
	coded := s.domainsWithPackages(repo)
	for _, d := range domains {
		c := t[d.ID]
		switch {
		case (c == nil || c.judged == 0) && coded[d.ID] && len(in.Hosts) > 0:
			out[d.ID] = hostedLight(in.Hosts, health)
		case (c == nil || c.judged == 0) && coded[d.ID]:
			out[d.ID] = Light{Value: Unknown, Why: "no workload of its own, and what runs its code is not known"}
		case c == nil || c.judged == 0:
			why := "no running workload of it on the map"
			if c != nil && c.cron > 0 {
				why = fmt.Sprintf("%d CronJobs only (not judged)", c.cron)
			}
			out[d.ID] = Light{Value: Nothing, Why: why}
		case c.down == 0 && c.degraded == 0:
			out[d.ID] = Light{Value: Good, Why: fmt.Sprintf("%d of %d workloads fully ready", c.judged-len(c.settling), c.judged)}
		case c.down == c.judged:
			out[d.ID] = Light{Value: Bad, Why: fmt.Sprintf("none of its %d workloads has a ready replica", c.judged) + shortNames(c.short)}
		default:
			out[d.ID] = Light{Value: Problem, Why: fmt.Sprintf("%d workloads: %d with no ready replica, %d short of replicas", c.judged, c.down, c.degraded) + shortNames(c.short)}
		}
		if c != nil && len(c.settling) > 0 {
			l := out[d.ID]
			l.Why += "; short just now, not counted yet" + shortNames(c.settling)
			out[d.ID] = l
		}
		if c != nil && c.away > 0 {
			l := out[d.ID]
			l.Why += fmt.Sprintf("; %d replicas on on-demand nodes that are off are not counted", c.away)
			out[d.ID] = l
		}
	}
	return out
}

// shortNamesMax bounds the workloads an alive light names, so a domain whose
// whole node went down keeps a readable why.
const shortNamesMax = 10

// shortNames lists the workloads short of ready replicas as "key ready/desired",
// sorted, so "which ones" is answered from the light itself.
func shortNames(short []string) string {
	if len(short) == 0 {
		return ""
	}
	sort.Strings(short)
	more := ""
	if len(short) > shortNamesMax {
		more = fmt.Sprintf(", and %d more", len(short)-shortNamesMax)
		short = short[:shortNamesMax]
	}
	return " (" + strings.Join(short, ", ") + more + ")"
}

// domainsWithPackages: the domains a package row of repo's table names.
func (s *Scanner) domainsWithPackages(repo string) map[string]bool {
	out := map[string]bool{}
	o, _ := s.lastOwners(repo)
	if o == nil {
		return out
	}
	for _, ds := range o.Packages {
		for _, d := range ds {
			out[d] = true
		}
	}
	return out
}

// hostedLight judges the workloads that run the platform's binaries.
func hostedLight(hosts []string, health map[string]Health) Light {
	var parts []string
	judged, down, degraded := 0, 0, 0
	for _, k := range hosts {
		h, ok := health[k]
		if !ok || !h.Judged || h.Desired == 0 {
			parts = append(parts, k+" not read")
			continue
		}
		judged++
		if h.Settling {
			parts = append(parts, fmt.Sprintf("%s %d/%d ready (just now, not counted yet)", k, h.Ready, h.Desired))
			continue
		}
		switch {
		case h.Ready == 0:
			down++
		case h.Ready < h.Desired:
			degraded++
		}
		parts = append(parts, fmt.Sprintf("%s %d/%d ready", k, h.Ready, h.Desired))
	}
	why := "no workload of its own; runs inside " + joinWhy(parts)
	switch {
	case judged == 0:
		return Light{Value: Unknown, Why: why}
	case down == judged:
		return Light{Value: Bad, Why: why}
	case down > 0 || degraded > 0 || judged < len(hosts):
		return Light{Value: Problem, Why: why}
	}
	return Light{Value: Good, Why: why}
}

func interfaceLights(ctx context.Context, domains []contractDomain, in StatusInputs) map[string]Light {
	out := map[string]Light{}
	var all []string
	for _, d := range domains {
		for _, r := range d.Contracts.RequestResponse {
			all = append(all, r.Path)
		}
	}
	windows := in.Windows
	if len(windows) == 0 {
		windows = []time.Duration{time.Hour}
	}
	counts := make([]map[string]RouteCount, len(windows))
	var err error
	if in.Requests != nil && len(all) > 0 {
		for i, w := range windows {
			if counts[i], err = in.Requests(ctx, all, w); err != nil {
				break
			}
		}
	}
	for _, d := range domains {
		if len(d.Contracts.RequestResponse) == 0 {
			out[d.ID] = Light{Value: Nothing, Why: "its contract names no HTTP route to measure"}
			continue
		}
		if in.Requests == nil || err != nil {
			why := "the request readings are not reachable from this platform"
			if err != nil {
				why = "the request readings could not be read: " + err.Error()
			}
			out[d.ID] = Light{Value: Unknown, Why: why}
			continue
		}
		var total, errs float64
		var why string
		var worst, failing, broken string // most 5xx; highest share of 5xx; miscounted
		var most, worstShare float64
		for i, w := range windows {
			total, errs, worst, failing, broken, most, worstShare = 0, 0, "", "", "", 0, 0
			seen := map[string]bool{}
			for _, r := range d.Contracts.RequestResponse {
				if seen[r.Path] {
					continue // one count per route, whatever the methods
				}
				seen[r.Path] = true
				total += counts[i][r.Path].Total
				errs += counts[i][r.Path].Errors
				n := counts[i][r.Path]
				if n.Broken() {
					broken = r.Path
				}
				if n.Errors > most {
					worst, most = r.Path, n.Errors
				}
				// one route failing under a busy domain's total
				if n.Total >= MinRequests && n.Errors/n.Total > worstShare {
					failing, worstShare = r.Path, n.Errors/n.Total
				}
			}
			why = fmt.Sprintf("%.0f requests in %.0fh to its %d routes, %.0f 5xx", total, w.Hours(), len(seen), errs)
			if worstShare >= problemShare {
				n := counts[i][failing]
				why += fmt.Sprintf(" (%s fails %.0f of %.0f; a route is a problem from %.0f%% of %d requests)", failing, n.Errors, n.Total, problemShare*100, MinRequests)
			} else if worst != "" {
				why += fmt.Sprintf(" (most: %s, %.0f of %.0f)", worst, most, counts[i][worst].Total)
			}
			if total >= MinRequests || broken != "" {
				break
			}
		}
		switch {
		case broken != "":
			out[d.ID] = Light{Value: Unknown, Why: "the requests do not count: the counter of " + broken + " started over in the window"}
		case total < MinRequests && errs == 0:
			out[d.ID] = Light{Value: Nothing, Why: "hardly called, nothing to judge: " + why}
		case total < MinRequests:
			out[d.ID] = Light{Value: Unknown, Why: "too few samples: " + why}
		case errs/total >= 0.5:
			out[d.ID] = Light{Value: Bad, Why: why}
		case errs/total >= problemShare || worstShare >= problemShare:
			out[d.ID] = Light{Value: Problem, Why: why}
		default:
			out[d.ID] = Light{Value: Good, Why: why}
		}
	}
	return out
}

func boundaryLights(ctx context.Context, repo string, domains []contractDomain, in StatusInputs) map[string]Light {
	out := map[string]Light{}
	var edges []Edge
	measured := false
	var err error
	if in.Boundary != nil {
		edges, measured, err = in.Boundary(ctx, repo)
	}
	for _, d := range domains {
		if !measured {
			why := "the domain graph is not measured yet"
			if in.Boundary == nil {
				why = "the domain graph is not read on this platform"
			} else if err != nil {
				why = "the domain graph could not be read: " + err.Error()
			}
			out[d.ID] = Light{Value: Unknown, Why: why}
			continue
		}
		var parts []string
		n := 0
		for _, e := range edges {
			if e.WrongWay && (e.From == d.ID || e.To == d.ID) {
				n += e.Imports
				parts = append(parts, fmt.Sprintf("%s -> %s (%d)", e.From, e.To, e.Imports))
			}
		}
		sort.Strings(parts)
		if n == 0 {
			out[d.ID] = Light{Value: Good, Why: "no import against the tiers in or out of it"}
			continue
		}
		out[d.ID] = Light{Value: Problem, Why: fmt.Sprintf("%d imports against the tiers: %s", n, joinWhy(parts))}
	}
	return out
}

// noteUnregistered adds to a boundary light's why the imports no contract
// names: the light's value judges direction only (S11 counts these), and a
// good light must not read as no such import (m_01M9DYPAAA).
func noteUnregistered(bound map[string]Light, refs []Reference) {
	for _, r := range refs {
		if r.Unregistered == 0 {
			continue
		}
		for _, id := range []string{r.From, r.To} {
			if l, ok := bound[id]; ok {
				l.Why += fmt.Sprintf("; unregistered %s -> %s (%d)", r.From, r.To, r.Unregistered)
				bound[id] = l
			}
		}
	}
}

// references judges every edge above the base against the contracts, and
// with uses adds the test imports and the events between domains.
func references(edges []Edge, domains []contractDomain, uses *Uses) ([]Reference, int) {
	registered := map[[2]string]bool{} // (user package, offered package)
	for _, d := range domains {
		for _, item := range d.Contracts.GoSurface {
			pkg := packageOf(item.Name)
			for _, u := range item.Users {
				registered[[2]string{u, pkg}] = true
			}
		}
	}
	rows, toBase := map[[3]string]*Reference{}, 0
	row := func(kind, from, to string) *Reference {
		k := [3]string{kind, from, to}
		if rows[k] == nil {
			rows[k] = &Reference{Kind: kind, From: from, To: to}
		}
		return rows[k]
	}
	for _, e := range edges {
		if e.ToBase {
			toBase += e.Imports
			continue
		}
		r := row("import", e.From, e.To)
		r.Imports, r.ProdImports, r.WrongWay = e.Imports, e.Imports, e.WrongWay
		for _, p := range e.Pairs {
			if registered[p] {
				r.Registered++
			} else {
				r.UnregisteredPairs = append(r.UnregisteredPairs, p[0]+" -> "+p[1])
			}
		}
		sort.Strings(r.UnregisteredPairs)
		r.Unregistered = r.Imports - r.Registered
	}
	if uses != nil {
		domainOf := map[string]string{}
		for _, p := range uses.Packages {
			domainOf[p.Dir] = p.Domain
		}
		for _, p := range uses.Packages {
			for _, q := range p.TestImports {
				from, to := p.Domain, domainOf[q]
				if q == p.Dir || from == "" || to == "" || from == to || to == uses.Base || from == mixedDomain || to == mixedDomain {
					continue
				}
				row("import", from, to).TestImports++
			}
		}
		for _, ev := range uses.Events {
			if ev.From != "" && ev.To != "" && ev.From != ev.To {
				row("event", ev.From, ev.To).Events++
			}
		}
	}
	out := make([]Reference, 0, len(rows))
	for _, r := range rows {
		out = append(out, *r)
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Kind != out[j].Kind {
			return out[i].Kind < out[j].Kind
		}
		if out[i].From != out[j].From {
			return out[i].From < out[j].From
		}
		return out[i].To < out[j].To
	})
	return out, toBase
}

// packageOf is the package of a go_surface name: "api/internal/x.Name" and
// "api/internal/x.Type.Method" are both of "api/internal/x".
func packageOf(name string) string {
	slash := strings.LastIndex(name, "/")
	if dot := strings.Index(name[slash+1:], "."); dot >= 0 {
		return name[:slash+1+dot]
	}
	return name
}

func joinWhy(parts []string) string {
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += "; "
		}
		out += p
	}
	return out
}

// KeepStatus computes and keeps the status.
func (s *Scanner) KeepStatus(ctx context.Context, in StatusInputs) {
	if in.Uses != nil {
		if k, ok := s.keptSections(); ok {
			in.Uses = onceUses(ctx, in.Uses, k.Repo)
			u, measured, err := in.Uses(ctx, k.Repo)
			s.keepUsers(ctx, k.Repo, u, measured, err)
		}
	}
	st := s.ComputeStatus(ctx, in)
	if len(st.Domains) == 0 {
		return // nothing scanned yet: the route says so without a kept file
	}
	if k, ok := s.keptSections(); ok {
		s.keepShapeSteps(st.Shape, s.now(), k.Commit)
	}
	st.Claims = s.claims(st.Domains)
	judged := s.keepCapabilities(ctx, in, &st)
	if k, ok := s.keptSections(); ok {
		var domains []contractDomain
		if json.Unmarshal(k.Domains, &domains) == nil {
			c := s.criteria(domains, st.Inventory)
			st.Criteria = &c
		}
	}
	var laws map[string]bool
	if in.LawCodes != nil {
		if codes, ok := in.LawCodes(ctx); ok {
			laws = codes
		}
	}
	if w, p := s.walls(laws); w.Measured {
		st.Walls, st.Policies = &w, &p
	}
	st.Homes = s.homes()
	var clauses []LawClause
	if in.LawClauses != nil {
		if c, ok := in.LawClauses(ctx); ok {
			clauses = c
		}
	}
	st.LawsLanding = s.landing(clauses)
	if st.LawsLanding.Measured && s.LandingChanged != nil {
		s.LandingChanged(ctx, *st.LawsLanding)
	}
	var score ProgressPoint
	s.score(&score, &st, judged)
	st.Daily = s.keepDaily(ctx, in, s.now(), st.Walls, st.Claims, st.LawsLanding, st.Checks, &score)
	st.Progress = progressOf(st.Daily)
	raw, err := json.Marshal(st)
	if err != nil {
		return
	}
	if err := s.kept().Write(keptStatus, raw); err != nil {
		slog.Warn("catalog: keep status", "err", err)
	}
}

// KeptStatus is the status last kept, the document GET /catalog/status
// serves; nil when none was computed yet. The plan's reading atom reads it
// (source catalog.status), the same contract the route answers.
func (s *Scanner) KeptStatus() ([]byte, error) { return s.kept().Read(keptStatus) }

// StatusSource names the kept status as a source of the plan's reading atom.
const StatusSource = "catalog.status"

// StatusRoute is GET /catalog/status: the status last kept.
type StatusRoute struct{ Scanner *Scanner }

func (rt StatusRoute) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	parts, bad := statusParts(r.URL.Query().Get("parts"))
	if bad != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "parts names the status's top-level fields to answer, comma separated; unknown: " + bad})
		return
	}
	raw, err := rt.Scanner.kept().Read(keptStatus)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	if raw == nil {
		writeJSON(w, http.StatusOK, Status{Version: Version, FreshWithinSeconds: FreshWithinSeconds, Stale: true, Domains: []DomainStatus{}, Note: "not computed yet"})
		return
	}
	out, err := rt.Scanner.renderStatus(raw, r.URL.Query().Get("parts"), parts)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": "kept status unreadable: " + err.Error()})
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(out)
}

// renderStatus is the answer for one kept status, parts and staleness,
// rendered once: the kept read is the same slice until the store is read
// again, so a later request with the same parts writes the same bytes.
func (s *Scanner) renderStatus(raw []byte, key string, parts map[string]bool) ([]byte, error) {
	var head struct {
		At                 time.Time `json:"at"`
		FreshWithinSeconds int       `json:"fresh_within_seconds"`
	}
	s.statusMu.Lock()
	if s.statusOf != &raw[0] || s.statusLen != len(raw) {
		s.statusOf, s.statusLen, s.statusOut = &raw[0], len(raw), map[string][]byte{}
		if err := json.Unmarshal(raw, &head); err != nil {
			s.statusMu.Unlock()
			return nil, err
		}
		s.statusAt, s.statusFresh = head.At, head.FreshWithinSeconds
	}
	at, fresh := s.statusAt, s.statusFresh
	s.statusMu.Unlock()
	if fresh == 0 {
		fresh = FreshWithinSeconds
	}
	stale := at.IsZero() || s.now().Sub(at) > time.Duration(fresh)*time.Second
	k := key
	if stale {
		k += "|stale"
	}
	s.statusMu.Lock()
	out, ok := s.statusOut[k]
	s.statusMu.Unlock()
	if ok {
		return out, nil
	}
	doc, err := markStale(raw, parts, fresh, stale)
	if err != nil {
		return nil, err
	}
	if out, err = json.Marshal(doc); err != nil {
		return nil, err
	}
	s.statusMu.Lock()
	if s.statusOf == &raw[0] && s.statusLen == len(raw) {
		if len(s.statusOut) >= 32 { // parts are a few lists; a flood of spellings is not kept
			s.statusOut = map[string][]byte{}
		}
		s.statusOut[k] = out
	}
	s.statusMu.Unlock()
	return out, nil
}

// statusHead are the fields every answer carries, whatever parts names.
var statusHead = map[string]bool{"version": true, "at": true, "commit": true, "fresh_within_seconds": true, "stale": true, "note": true}

// statusParts reads ?parts=: the top-level fields of Status to answer besides
// the head (nil: all of them); bad is the first name Status has not.
func statusParts(q string) (map[string]bool, string) {
	if strings.TrimSpace(q) == "" {
		return nil, ""
	}
	known := map[string]bool{}
	t := reflect.TypeOf(Status{})
	for i := 0; i < t.NumField(); i++ {
		known[strings.Split(t.Field(i).Tag.Get("json"), ",")[0]] = true
	}
	out := map[string]bool{}
	for _, p := range strings.Split(q, ",") {
		p = strings.TrimSpace(p)
		if p == "" {
			continue
		}
		if !known[p] {
			return nil, p
		}
		out[p] = true
	}
	return out, ""
}

// markStale is the kept status with stale set on it and on its domains,
// keeping only the head and parts (nil: every field). Only the domains are
// decoded; the other fields pass through as kept.
func markStale(raw []byte, parts map[string]bool, fresh int, stale bool) (map[string]json.RawMessage, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	for k := range doc {
		if parts != nil && !parts[k] && !statusHead[k] {
			delete(doc, k)
		}
	}
	doc["fresh_within_seconds"], _ = json.Marshal(fresh)
	doc["stale"], _ = json.Marshal(stale)
	if d, ok := doc["domains"]; ok {
		var domains []map[string]json.RawMessage
		if err := json.Unmarshal(d, &domains); err != nil {
			return nil, err
		}
		for _, x := range domains {
			x["stale"], _ = json.Marshal(stale)
		}
		doc["domains"], _ = json.Marshal(domains)
	}
	return doc, nil
}
