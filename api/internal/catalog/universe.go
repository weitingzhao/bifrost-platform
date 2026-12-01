package catalog

import (
	"encoding/json"
	"log/slog"
	"net/http"
	"sort"
	"time"
)

// What the checkups look at (LAW-10: one map): the universe is the
// repositories the registry puts in the foundation and shared tiers that
// the map does not claim for payload, each at the main commit this round
// read. The files are git's at that commit; the map keeps no list of them.
// How well a checkup covers them is a reading of the evaluation domain.

// UniverseTiers are the registry tiers whose repositories are checked.
var UniverseTiers = map[string]bool{"foundation": true, "shared": true}

const keptUniversePrefix = "universe-"

// UniverseRepo is one repository of the universe as this round read it.
type UniverseRepo struct {
	Repo   string    `json:"repo"`
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
}

// keepUniverse keeps the commit this round read of repo.
func (s *Scanner) keepUniverse(repo string, t Tree, now time.Time) {
	u := UniverseRepo{Repo: repo, Commit: t.Commit, At: now.UTC()}
	if out, err := json.Marshal(u); err == nil {
		if err := s.kept().Write(keptUniversePrefix+repo, out); err != nil {
			slog.Warn("catalog: keep universe", "repo", repo, "err", err)
		}
	}
}

// UniverseDoc is GET /api/v1/catalog/universe.
type UniverseDoc struct {
	Version int            `json:"version"`
	Tiers   []string       `json:"tiers"`
	Repos   []UniverseRepo `json:"repos"`
	// Left are the organization's other repositories and why each is not
	// in the universe ("payload", "tier <t>", "not in the registry").
	Left map[string]string `json:"left"`
	// Missing are universe repositories the registry names that no round
	// has read.
	Missing []string `json:"missing"`
}

func (s *Scanner) universe() UniverseDoc {
	d := UniverseDoc{Version: Version, Tiers: []string{"foundation", "shared"}, Repos: []UniverseRepo{}, Left: map[string]string{}, Missing: []string{}}
	tiers := map[string]string{}
	if raw, err := s.kept().Read(keptRepoRegistry); err == nil && raw != nil {
		var k keptRepoRows
		if json.Unmarshal(raw, &k) == nil {
			for _, r := range k.Rows {
				tiers[r.Name] = r.Tier
			}
		}
	}
	for _, repo := range s.repoNames() {
		tier, registered := tiers[repo]
		switch {
		case s.repoClaim(repo) == OutOfScopeDomain:
			d.Left[repo] = "payload (#809)"
			continue
		case !registered:
			d.Left[repo] = "not in the registry"
			continue
		case !UniverseTiers[tier]:
			d.Left[repo] = "tier " + tier
			continue
		}
		raw, err := s.kept().Read(keptUniversePrefix + repo)
		var u UniverseRepo
		if err != nil || raw == nil || json.Unmarshal(raw, &u) != nil {
			d.Missing = append(d.Missing, repo)
			continue
		}
		d.Repos = append(d.Repos, u)
	}
	sort.Slice(d.Repos, func(i, j int) bool { return d.Repos[i].Repo < d.Repos[j].Repo })
	return d
}

// Universe is what GET /api/v1/catalog/universe serves: the kept universe,
// read from the scanner's store (no Gitea read).
func (s *Scanner) Universe() UniverseDoc { return s.universe() }

// UniverseRoute is GET /api/v1/catalog/universe.
type UniverseRoute struct{ Scanner *Scanner }

func (rt UniverseRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, rt.Scanner.universe())
}
