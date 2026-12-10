package catalog

import (
	"encoding/json"
	"log/slog"
	"sort"
	"strconv"
	"time"

	"gopkg.in/yaml.v3"
)

// Class repository is compared with its registry (R0B: one list of
// repositories). The registry has one row per repository with its tier,
// domain, visibility, whether it lands through ready/ and its purpose; the
// index names where it is ("<repo>:<path>"), never this code. Each round the
// map compares it with the Gitea organization's listing (the round's
// repositories) and keeps both differences. It registers and answers; it
// judges nothing. A repository enters the registry before the organization
// and stays in it as retired after it leaves, so additions and removals both
// show as differences.
//
// It also counts the live repositories of each tier: a tier of more than
// LayerMax is split too fine and shows as a problem.
//
// lands: LAW-11.1 kind: measure
// lands: LAW-11.2 kind: measure

const keptRepoRegistry = "repo-registry"

// RetiredTier is the tier of a repository kept in the registry after it is
// retired: it is not expected on the organization's live listing, and one
// still listed there is a problem.
const RetiredTier = "retired"

// LayerMax is the most repositories one tier holds before it reads as split
// too fine (LAW-11.2).
const LayerMax = 16

// RepositoryRow is one row of the registry as the map keeps it.
type RepositoryRow struct {
	Name    string `json:"name" yaml:"name"`
	Tier    string `json:"tier,omitempty" yaml:"tier"`
	Domain  string `json:"domain,omitempty" yaml:"domain"`
	Public  *bool  `json:"public,omitempty" yaml:"public"`
	Ready   *bool  `json:"ready,omitempty" yaml:"ready"`
	Purpose string `json:"purpose,omitempty" yaml:"purpose"`
}

type keptRepoRows struct {
	Repo   string          `json:"repo"`
	Commit string          `json:"commit"`
	Path   string          `json:"path"`
	At     time.Time       `json:"at"`
	Rows   []RepositoryRow `json:"rows"`
}

// keepRepoRegistry keeps the registry when repo is the one the index names
// for class repository.
func (s *Scanner) keepRepoRegistry(repo string, t Tree) {
	srcRepo, file, ok := s.classSource("repository")
	if !ok || srcRepo != repo {
		return
	}
	raw, found, err := t.Read(file)
	if err != nil || !found {
		return
	}
	var doc struct {
		Repositories []RepositoryRow `yaml:"repositories"`
	}
	if err := yaml.Unmarshal(raw, &doc); err != nil {
		slog.Warn("catalog: repository registry", "err", err)
		return
	}
	k := keptRepoRows{Repo: repo, Commit: t.Commit, Path: file, At: time.Now().UTC(), Rows: doc.Repositories}
	if k.Rows == nil {
		k.Rows = []RepositoryRow{}
	}
	if out, err := json.Marshal(k); err == nil {
		if err := s.kept().Write(keptRepoRegistry, out); err != nil {
			slog.Warn("catalog: keep repository registry", "err", err)
		}
	}
}

// registryClaim is the claim a repository's row of the kept registry makes
// of the whole repository, nil for no row, a row with no domain or a retired
// one. The caller applies it only to a repository with no ownership table of
// its own, and only where no review is written (m_01M9GD5X).
func (s *Scanner) registryClaim(repo string) *Review {
	raw, err := s.kept().Read(keptRepoRegistry)
	var k keptRepoRows
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		return nil
	}
	for _, r := range k.Rows {
		if r.Name == repo && r.Domain != "" && r.Tier != RetiredTier {
			return &Review{Verdict: VerdictClaim, Domain: r.Domain, By: "registry",
				Reason: "the repository registry's row (" + k.Repo + ":" + k.Path + ")"}
		}
	}
	return nil
}

// repositoryCheck compares the registry with the organization's listing:
// listed but not registered, registered (and not retired) but not listed.
// Problems are a row named twice, a row with no name, a domain the table
// does not have, a retired repository still listed, and a domain that
// differs from the map's claim of that repository in its review file (the
// claim wins: the registry's domain column follows it).
func (s *Scanner) repositoryCheck(domains []contractDomain) ClassCheck {
	c := ClassCheck{Class: "repository", NotRegistered: []string{}, NotLive: []string{}, Problems: []string{}}
	raw, err := s.kept().Read(keptRepoRegistry)
	if err != nil || raw == nil {
		c.Note = "no scan has kept the repository registry yet (the file the index names for class repository)"
		return c
	}
	var k keptRepoRows
	if json.Unmarshal(raw, &k) != nil {
		c.Note = "the kept repository registry does not read"
		return c
	}
	var live []string
	if raw, err := s.kept().Read(keptRepos); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &live)
	}
	if len(live) == 0 {
		c.Note = "no round has kept the organization's listing yet"
		return c
	}
	claims := map[string]map[string]Review{}
	if raw, err := s.kept().Read(keptOthers); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &claims)
	}
	known := map[string]bool{}
	for _, d := range domains {
		known[d.ID] = true
	}
	// The round also scans the cluster and the platform database as
	// repositories of the pool; they are not in the organization.
	orgs := live[:0:0]
	for _, r := range live {
		if r != ClusterRepo && r != DatabaseRepo {
			orgs = append(orgs, r)
		}
	}
	live = orgs
	listed := map[string]bool{}
	for _, r := range live {
		listed[r] = true
	}
	rows := map[string]int{}
	for _, r := range k.Rows {
		if r.Name == "" {
			c.Problems = append(c.Problems, "a row with no name")
			continue
		}
		rows[r.Name]++
		if rows[r.Name] == 2 {
			c.Problems = append(c.Problems, r.Name+": named by more than one row")
		}
		switch {
		case r.Tier == RetiredTier && listed[r.Name]:
			c.Problems = append(c.Problems, r.Name+": retired but still in the organization")
		case r.Tier != RetiredTier && !listed[r.Name] && rows[r.Name] == 1:
			c.NotLive = append(c.NotLive, r.Name)
		}
		if r.Domain != "" && len(known) > 0 && !known[r.Domain] {
			c.Problems = append(c.Problems, r.Name+": domain "+r.Domain+" is not a domain of the table")
		}
		if cl, ok := claims[r.Name]["."]; ok && cl.Verdict == VerdictClaim && cl.Domain != "" && r.Domain != cl.Domain {
			c.Problems = append(c.Problems, r.Name+": domain "+orNone(r.Domain)+" but the map's claim is "+cl.Domain)
		}
	}
	c.Tiers = map[string]int{}
	seen := map[string]bool{}
	for _, r := range k.Rows {
		if r.Name == "" || r.Tier == RetiredTier || !listed[r.Name] || seen[r.Name] {
			continue
		}
		seen[r.Name] = true
		c.Tiers[orNone(r.Tier)]++
	}
	for tier, n := range c.Tiers {
		if n > LayerMax {
			c.Problems = append(c.Problems, "tier "+tier+": "+strconv.Itoa(n)+" repositories, more than "+strconv.Itoa(LayerMax))
		}
	}
	for _, r := range live {
		if rows[r] == 0 {
			c.NotRegistered = append(c.NotRegistered, r)
		}
	}
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	sort.Strings(c.Problems)
	c.Measured, c.Registered, c.Live = true, len(rows), len(live)
	return c
}

func orNone(s string) string {
	if s == "" {
		return "(none)"
	}
	return s
}

// Repositories is the registry's
// rows as the last round read them, with where they were read from. Measured
// is false before any round kept the registry.
type Repositories struct {
	Version  int             `json:"version"`
	Measured bool            `json:"measured"`
	Note     string          `json:"note,omitempty"`
	Repo     string          `json:"repo,omitempty"`
	Commit   string          `json:"commit,omitempty"`
	Path     string          `json:"path,omitempty"`
	At       *time.Time      `json:"at,omitempty"`
	Rows     []RepositoryRow `json:"rows"`
}

// Repositories reads the kept registry; it never reads Gitea.
func (s *Scanner) Repositories() Repositories {
	out := Repositories{Version: Version, Rows: []RepositoryRow{}}
	raw, err := s.kept().Read(keptRepoRegistry)
	var k keptRepoRows
	if err != nil || raw == nil || json.Unmarshal(raw, &k) != nil {
		out.Note = "no round has kept the repository registry yet"
		return out
	}
	out.Measured, out.Repo, out.Commit, out.Path, out.Rows = true, k.Repo, k.Commit, k.Path, k.Rows
	if !k.At.IsZero() {
		at := k.At
		out.At = &at
	}
	return out
}
