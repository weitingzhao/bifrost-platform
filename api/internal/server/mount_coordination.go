package server

import (
	"context"
	"errors"
	"slices"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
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
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/agent/sessions/manifests", s.agentThreads.HandleManifests)
	// The evaluation readout (LAW-8, the metrics line): each number from kept
	// records over a closed window, with its definition version, window,
	// sample count and source. Read-only; viewer and above.
	// wall_blocks names a commit's seat from its message, read through Gitea.
	var commitMessage coordassembly.EvalCommitMessage
	var commitFiles coordassembly.EvalCommitFiles
	if s.delivery != nil {
		// Messages of commits on main come 50 a request from main's history
		// (evalreadings.PagedMessages), a landed ready/ commit's from its copy
		// there, the rest one at a time, once per environment: their trailers
		// are kept in the ledger (evalreadings.KeptMessages).
		s.evalMessages.once.Do(func() {
			history := &gitread.Trees{Access: gitAccess(s.delivery.GiteaAccess), Client: &http.Client{Timeout: 20 * time.Second}}
			s.evalMessages.read = coordassembly.EvalPagedMessages(coordassembly.EvalKeptMessages(s.delivery.PolicyFacts().CommitMessage, s.recordDB), coordassembly.EvalGiteaPages(history.Get), coordassembly.EvalLandingChanges(s.recordDB))
		})
		commitMessage = s.evalMessages.read
		commitFiles = s.delivery.PolicyFacts().CommitFiles
	}
	// The line_* readings name a session's domain from the seat roster the
	// map last kept: the first of its seats that has one (a thread may sit a
	// seat with no domain and one with a domain).
	// A thread that sat a seat before the one sitting it now (the roster's
	// successions) reads as that seat's: a line's earlier sessions are the
	// line's, so a window before a seat changed hands keeps its domain.
	// nil: the roster's history is not read yet (coord.SuccessionReader).
	successors := func() coordassembly.CoordSuccessors {
		doc := s.catalogScanner().Seats()
		now, sitting := doc.SittingNow()
		return s.seatSucc.Successors(coordassembly.CoordRosterRef{Repo: doc.Repo, Commit: doc.Commit, Path: doc.Path, Now: now, Sitting: sitting})
	}
	pastSeat := func(session string, seat func(catalog.Seat) []string) []string {
		doc := s.catalogScanner().Seats()
		pred := successors().Predecessors
		for _, st := range doc.Seats {
			if st.Domain == "" || st.Thread == "" || st.Via == "liaison" {
				continue
			}
			for _, p := range pred(st.Thread) {
				if strings.TrimPrefix(p, "thread:") == session {
					return seat(st)
				}
			}
		}
		return nil
	}
	domainOf := func(session string) string {
		for _, st := range s.catalogScanner().Seats().Seats {
			if st.Domain != "" && strings.TrimPrefix(st.Thread, "thread:") == session {
				return st.Domain
			}
		}
		if d := pastSeat(session, func(st catalog.Seat) []string { return []string{st.Domain} }); len(d) > 0 {
			return d[0]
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
		return pastSeat(session, func(st catalog.Seat) []string { return append([]string{st.Domain}, st.AlsoDomains...) })
	}
	var agentCommits coordassembly.EvalAgentCommits
	if s.lineage != nil {
		agentCommits = func(days int) ([]coordassembly.EvalAgentCommit, bool) {
			cs, ok := s.lineage.CachedCommits(days)
			out := make([]coordassembly.EvalAgentCommit, 0, len(cs))
			for _, c := range cs {
				out = append(out, coordassembly.EvalAgentCommit{Repo: c.Repo, SHA: c.SHA, Session: c.Session, Ref: c.Ref, At: c.At, Work: c.Work})
			}
			return out, ok
		}
	}
	pathOwner := coordassembly.EvalMemoPathOwner(func(repo string) (func(string) ([]string, bool), error) {
		of, err := s.catalogScanner().OwnerLookup(repo)
		if err != nil {
			return nil, err
		}
		return func(p string) ([]string, bool) { o := of(p); return o.Domains, o.Perceived }, nil
	}, time.Now)
	lookups := coordassembly.EvalLookups{Cache: coordassembly.EvalNewCache(), Tasks: s.evalFailedTasks, UnitInstalls: evalUnitInstalls, Read: commitMessage, DomainOf: domainOf, MapStatus: s.catalogScanner().KeptStatus,
		Commits: agentCommits, Files: commitFiles, PathOwner: pathOwner, SeatDomains: seatDomains,
		SeatsRead: func() bool { return successors() != nil },
		D10: func() (string, error) {
			if s.cfg == nil {
				return "", errors.New("no platform config")
			}
			return coordassembly.EvalReadD10(s.cfg.OpsContextPath)
		},
		LedgerWaits: func(ctx context.Context, at time.Time) (coordassembly.EvalLedgerWaitState, error) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil {
				return coordassembly.EvalLedgerWaitState{}, errors.New("agent runtime not wired")
			}
			a := s.agentRuntime.api
			st, err := ownerassembly.LedgerRoutes{Host: host{a}, Evidence: a.LedgerEvidence}.StructureAt(ctx, at)
			return coordassembly.EvalLedgerWaitState{Cycles: st.WaitCycles, Unowned: st.WaitsUnowned.IDs}, err
		},
		// A row's target and met: the ledger's standards bound to it.
		Targets: func(ctx context.Context) ([]coordassembly.EvalTarget, error) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil {
				return nil, errors.New("agent runtime not wired")
			}
			entries, err := ownerassembly.LedgerRead(ctx, s.agentRuntime.api.DB)
			var out []coordassembly.EvalTarget
			for id, e := range entries {
				if r := e.Reading; r != nil && r.Source == "evaluation" && e.Kind == ownerassembly.LedgerKindStandard && e.Dropped == "" && e.Archived == "" {
					out = append(out, coordassembly.EvalTarget{Standard: id, Name: r.Name, Labels: r.Labels, Target: r.Target, Better: r.Better})
				}
			}
			slices.SortFunc(out, func(a, b coordassembly.EvalTarget) int { return strings.Compare(a.Standard, b.Standard) })
			return out, err
		},
		// audit_conclusions: the threads that sit an audit seat now and the
		// ones that sat it before (the roster's successions).
		Auditors: func() []string {
			doc := s.catalogScanner().Seats()
			pred := successors().Predecessors
			var out []string
			for _, st := range doc.Seats {
				if st.Thread == "" || st.Via == "liaison" || (st.Domain != "audit" && !slices.Contains(st.AlsoDomains, "audit")) {
					continue
				}
				for _, t := range append([]string{st.Thread}, pred(st.Thread)...) {
					if t = strings.TrimPrefix(t, "thread:"); t != "" {
						out = append(out, "thread:"+t)
					}
				}
			}
			return out
		}}
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/readings/evaluation", coordassembly.EvalHandler(s.recordDB, s.evalProm, lookups, nil))
	// The places behind law_scan_<scan>, each with the map's owner of its path.
	r.With(s.auth.Require(actuation.RoleViewer)).Get("/readings/law-scan/places", coordassembly.EvalLawScanPlacesHandler(s.recordDB, pathOwner, nil))
	s.evalLatest = coordassembly.EvalLatest(s.recordDB, s.evalProm, lookups, nil)
	// The same lookup on a clock a day back reads the day before the last
	// ended one (the readout's days are Chicago's, as the brief's zone): a
	// closed window, computed and kept like the other.
	if loc, err := time.LoadLocation(ownerassembly.PlanBriefZone); err == nil {
		s.evalBefore = coordassembly.EvalLatest(s.recordDB, s.evalProm, lookups, func() time.Time {
			_, before := ownerassembly.LedgerDayEnds(time.Now(), loc)
			// ClosedWindow(t, 1) is the day before t's: t is midday of the
			// last ended day, so the window is the day before it.
			return before.Add(12 * time.Hour)
		})
	}
	// A checker's raw record of what one audit check read of a repository
	// (evalreadings/checkup); the same writers as /bus/guard-blocks.
	writers := s.auth.RequireAny(actuation.RoleReporter, actuation.RoleOperator, actuation.RoleAdmin)
	r.With(writers).Post("/readings/checkup-coverage", s.guard("record_checkup_coverage", s.checkup.HandleRecord))
	// A law scanner's raw record of the places it found in a repository.
	r.With(writers).Post("/readings/law-scan", s.guard("record_law_scan", s.checkup.HandleLawScan))
}
