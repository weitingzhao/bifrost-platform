package catalog

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"sort"
	"time"
)

// The repositories we keep, one row each: the registry's row and the
// organization's listing of the same round, joined with the newest commit of
// main and who uses it. It reads what the rounds kept, never Gitea.

const keptRepoHeadPrefix = "repo-head-"

// The states of a repository: in use is registered and listed; not built is
// registered and not listed (Gitea's empty ones are not listed); not
// registered is listed without a row; retired is the registry's word.
const (
	RepoInUse         = "in_use"
	RepoNotBuilt      = "not_built"
	RepoNotRegistered = "not_registered"
	RepoRetired       = "retired"
)

type keptRepoHead struct {
	Commit string    `json:"commit"`
	At     time.Time `json:"at"`
}

// keepRepoHead keeps when the commit main points at landed. An unchanged
// head is not asked again; one whose time could not be read is asked the
// next round.
func (s *Scanner) keepRepoHead(ctx context.Context, repo, commit string) {
	if s.CommitTime == nil || commit == "" || s.repoHead(repo).Commit == commit {
		return
	}
	c, cancel := context.WithTimeout(ctx, 10*time.Second)
	at, err := s.CommitTime(c, repo, commit)
	cancel()
	if err != nil || at.IsZero() {
		return
	}
	if raw, err := json.Marshal(keptRepoHead{Commit: commit, At: at.UTC()}); err == nil {
		if err := s.kept().Write(keptRepoHeadPrefix+repo, raw); err != nil {
			slog.Warn("catalog: keep a repository's newest commit", "repo", repo, "err", err)
		}
	}
}

func (s *Scanner) repoHead(repo string) keptRepoHead {
	var h keptRepoHead
	if raw, err := s.kept().Read(keptRepoHeadPrefix + repo); err == nil && raw != nil {
		_ = json.Unmarshal(raw, &h)
	}
	return h
}

// RepoUse is one repository that clones or builds another, with the version
// of its package it pins when its package.json pins one.
type RepoUse struct {
	Repo    string `json:"repo"`
	Version string `json:"version,omitempty"`
}

// RepoListRow is one repository.
type RepoListRow struct {
	Name    string `json:"name"`
	State   string `json:"state"`
	Purpose string `json:"purpose,omitempty"`
	Tier    string `json:"tier,omitempty"`
	Domain  string `json:"domain,omitempty"`
	// Public as the registry says it; null for a repository with no row.
	Public *bool `json:"public"`
	// LastCommit is when main's newest commit landed, null when the last
	// round could not read it (or there is no main to read).
	LastCommit *time.Time `json:"last_commit"`
	// UsedBy are the repositories whose pipelines or build files name it.
	UsedBy []RepoUse `json:"used_by"`
}

// RepoList is GET /catalog/repositories.
type RepoList struct {
	Version  int        `json:"version"`
	Measured bool       `json:"measured"`
	Note     string     `json:"note,omitempty"`
	At       *time.Time `json:"at,omitempty"`
	// States counts the rows by state, every state present.
	States map[string]int `json:"states"`
	// Check is the round's check of class repository, the same one the
	// status carries.
	Check *ClassCheck   `json:"check,omitempty"`
	Rows  []RepoListRow `json:"rows"`
	// UsesNotRead are the repositories whose files no round has read for
	// names: a used_by may lack them.
	UsesNotRead []string `json:"uses_not_read"`
}

// RepoList joins what the rounds kept. A registered name is one row however
// many rows name it (the check says so); the registry's own repository is
// left out of used_by, since it names every other by design.
func (s *Scanner) RepoList() RepoList {
	out := RepoList{Version: Version, States: map[string]int{RepoInUse: 0, RepoNotBuilt: 0, RepoNotRegistered: 0, RepoRetired: 0},
		Rows: []RepoListRow{}, UsesNotRead: []string{}}
	var domains []contractDomain
	if k, ok := s.keptSections(); ok {
		_ = json.Unmarshal(k.Domains, &domains)
	}
	check := s.repositoryCheck(domains)
	if !check.Measured {
		out.Note = check.Note
		return out
	}
	reg := s.Repositories()
	out.Measured, out.At, out.Check = true, reg.At, &check

	listed := map[string]bool{}
	for _, n := range s.repoNames() {
		listed[n] = true
	}
	registered := map[string]bool{}
	for _, r := range reg.Rows {
		if r.Name == "" || registered[r.Name] {
			continue
		}
		registered[r.Name] = true
		row := RepoListRow{Name: r.Name, Purpose: r.Purpose, Tier: r.Tier, Domain: r.Domain, Public: r.Public}
		switch {
		case r.Tier == RetiredTier:
			row.State = RepoRetired
		case listed[r.Name]:
			row.State = RepoInUse
		default:
			row.State = RepoNotBuilt
		}
		out.Rows = append(out.Rows, row)
	}
	for n := range listed {
		if !registered[n] {
			out.Rows = append(out.Rows, RepoListRow{Name: n, State: RepoNotRegistered})
		}
	}
	sort.Slice(out.Rows, func(i, j int) bool { return out.Rows[i].Name < out.Rows[j].Name })

	uses, _ := s.repoUsers("")
	for _, n := range uses.NotRead {
		if n != ClusterRepo {
			out.UsesNotRead = append(out.UsesNotRead, n)
		}
	}
	by := map[string][]RepoUse{}
	for _, u := range uses.Repos {
		for _, x := range u.Users {
			if x.From == reg.Repo || x.Kinds["clone"]+x.Kinds["build"] == 0 {
				continue
			}
			use := RepoUse{Repo: x.From}
			for _, f := range x.Files {
				if f.Version != "" {
					use.Version = f.Version
					break
				}
			}
			by[u.Repo] = append(by[u.Repo], use)
		}
	}
	for i := range out.Rows {
		row := &out.Rows[i]
		out.States[row.State]++
		if row.UsedBy = by[row.Name]; row.UsedBy == nil {
			row.UsedBy = []RepoUse{}
		}
		// A head kept for another commit than the last scan's is not main's
		// newest: unread is said, not an old time.
		if p, _ := s.Last(row.Name); listed[row.Name] && p != nil && p.Measured {
			if h := s.repoHead(row.Name); h.Commit == p.Commit && !h.At.IsZero() {
				at := h.At
				row.LastCommit = &at
			}
		}
	}
	return out
}

// RepositoriesRoute is GET /catalog/repositories.
type RepositoriesRoute struct{ Scanner *Scanner }

func (rt RepositoriesRoute) ServeHTTP(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, rt.Scanner.RepoList())
}
