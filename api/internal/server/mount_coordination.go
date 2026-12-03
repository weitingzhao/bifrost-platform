package server

import (
	"strings"
	"sync"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	"github.com/weitingzhao/bifrost-platform/api/internal/evalreadings"
)

// mountCoordination registers the coordination domain's routes under /api/v1. They were lines
// of Router until 2026-11-16, in one list ordered by who may call them; each
// route keeps its path, its handler and the same gate.
func (s *Server) mountCoordination(r chi.Router) {
	r.Group(func(r chi.Router) {
		r.Use(s.auth.Require(actuation.RoleReporter))
		// A session's own turn and tool events (W-54); same token as its title.
		r.Post("/agent/threads/heartbeat", s.agentThreads.HandleBeat)
		// One machine's hook wiring and token readability (W-57).
		r.Post("/agent/hosts/heartbeat", s.agentThreads.HandleHost)
	})
	// Titles and host names: viewer and above.
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/agent/threads", s.agentThreads.HandleList)
	// The hooks each host and vendor last reported (Station page): names only.
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/agent/hosts/hooks", s.agentThreads.HandleHooks)
	// The evaluation readout (LAW-8, the metrics line): each number from kept
	// records over a closed window, with its definition version, window,
	// sample count and source. Read-only; viewer and above.
	// wall_blocks names a commit's seat from its message, read through Gitea.
	var commitMessage evalreadings.CommitMessage
	var commitFiles evalreadings.CommitFiles
	if s.delivery != nil {
		commitMessage = s.delivery.PolicyFacts().CommitMessage
		commitFiles = s.delivery.PolicyFacts().CommitFiles
	}
	// The line_* readings name a session's domain from the seat roster the
	// map last kept: the first of its seats that has one (a thread may sit a
	// seat with no domain and one with a domain).
	domainOf := func(session string) string {
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Domain != "" && strings.TrimPrefix(st.Thread, "thread:") == session {
				return st.Domain
			}
		}
		return ""
	}
	// line_out_of_domain: a session's domains are its seat's domain and
	// also_domains; the agent commits come from lineage, a commit's changed
	// paths from delivery and a path's owner from the map (pathOwner).
	seatDomains := func(session string) []string {
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Domain != "" && strings.TrimPrefix(st.Thread, "thread:") == session {
				return append([]string{st.Domain}, st.AlsoDomains...)
			}
		}
		return nil
	}
	var agentCommits evalreadings.AgentCommits
	if s.lineage != nil {
		agentCommits = func(days int) []evalreadings.AgentCommit {
			cs := s.lineage.Commits(days)
			out := make([]evalreadings.AgentCommit, 0, len(cs))
			for _, c := range cs {
				out = append(out, evalreadings.AgentCommit{Repo: c.Repo, SHA: c.SHA, Session: c.Session, Ref: c.Ref, At: c.At})
			}
			return out
		}
	}
	lookups := evalreadings.Lookups{Tasks: s.evalFailedTasks, Read: commitMessage, DomainOf: domainOf, MapStatus: s.catalogScanner().KeptStatus,
		Commits: agentCommits, Files: commitFiles, PathOwner: pathOwners(s.catalogScanner().OwnerLookup, time.Now), SeatDomains: seatDomains}
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/readings/evaluation", evalreadings.Handler(s.recordDB, s.evalProm, lookups, nil))
	s.evalLatest = evalreadings.Latest(s.recordDB, s.evalProm, lookups, nil)
	// A checker's raw record of what one audit check read of a repository
	// (evalreadings/checkup); the same writers as /bus/guard-blocks.
	writers := s.auth.RequireAny(actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin)
	r.With(writers).Post("/readings/checkup-coverage", s.guard("record_checkup_coverage", s.checkup.HandleRecord))
	// A law scanner's raw record of the places it found in a repository.
	r.With(writers).Post("/readings/law-scan", s.guard("record_law_scan", s.checkup.HandleLawScan))
}

// pathOwnerTTL is how long one repository's owner tables are reused before
// the map's newest scan is read again.
const pathOwnerTTL = 10 * time.Minute

// pathOwners answers a path's owning domains by the map, reading each
// repository's owner tables once per pathOwnerTTL (a readout asks for many
// paths of a few repositories).
func pathOwners(lookup func(repo string) (func(path string) catalog.Owner, error), now func() time.Time) evalreadings.PathOwner {
	type entry struct {
		at time.Time
		of func(path string) catalog.Owner
	}
	var mu sync.Mutex
	memo := map[string]entry{}
	return func(repo, path string) ([]string, bool, error) {
		mu.Lock()
		e, ok := memo[repo]
		mu.Unlock()
		if !ok || now().Sub(e.at) > pathOwnerTTL {
			of, err := lookup(repo)
			if err != nil {
				return nil, false, err
			}
			e = entry{at: now(), of: of}
			mu.Lock()
			memo[repo] = e
			mu.Unlock()
		}
		o := e.of(path)
		return o.Domains, o.Perceived, nil
	}
}
