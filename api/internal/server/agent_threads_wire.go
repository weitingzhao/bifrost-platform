package server

import (
	"context"
	"errors"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/ownernotice"
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
)

// agentThreadNotice fills the message type with the owner domain's link and
// fallback. It stays here: agentthreads may not import approvalnotify, and
// approvalhome may not either (questions imports approvalhome and must not
// reach approvalnotify).
func agentThreadNotice(title, body, kind, id string) ownerassembly.NoticeMessage {
	return ownerassembly.NoticeMessage{
		Title: title, Message: body, ClickURL: ownerassembly.ConsoleNeedsYou,
		Fallback: ownerassembly.LookFallback, Kind: kind, ID: id,
	}
}

// wireSessionBindings joins the thread list and the agent runtime: a
// session's binding reads the runtime's external work, and the plan view's
// coverage counts the sessions. Called once both are wired.
func (s *Server) wireSessionBindings() {
	if s.agentThreads == nil {
		return
	}
	lineageassembly.BindWorks(s.agentThreads, func() (eventlog.DB, error) {
		if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil {
			return nil, errors.New("the agent runtime database is not configured")
		}
		db := s.agentRuntime.api.DB
		if late, ok := db.(agentrtReady); ok && !late.Ready() {
			return nil, errors.New("the agent runtime database is not connected yet")
		}
		return db, nil
	})
	if s.agentRuntime != nil && s.agentRuntime.api != nil {
		s.agentRuntime.api.Sessions = func(ctx context.Context) (any, error) { return s.agentThreads.SessionCoverage(ctx) }
	}
	// A session's billing account is the seat roster's, as the map last
	// kept it (LANE-COMPUTE).
	s.agentThreads.UseAccounts(func() map[string]string { return seatAccounts(s.catalogScanner().Seats().Seats) })
}

// seatAccounts is the roster's account by session (charters/seats.yaml,
// account). A seat reached only through its liaison names no session of
// its own; a session two rows give different accounts is left out, since
// the roster does not say which.
func seatAccounts(seats []catalog.Seat) map[string]string {
	out := map[string]string{}
	split := map[string]bool{}
	for _, st := range seats {
		session := strings.TrimPrefix(st.Thread, "thread:")
		if st.Account == "" || st.Via == "liaison" || session == "" || session == st.Thread {
			continue
		}
		if a, ok := out[session]; ok && a != st.Account {
			split[session] = true
		}
		out[session] = st.Account
	}
	for session := range split {
		delete(out, session)
	}
	return out
}

// wireAgentThreads serves the heartbeat routes and, in the workers role,
// starts the silent-thread watch.
func (s *Server) wireAgentThreads(dataDir string, role config.Role, titleStore *lineageassembly.TitleStore) {
	s.agentThreads = lineageassembly.NewThreads(lineageassembly.ThreadsLent{
		DataDir: dataDir, RunsAPI: role.RunsAPI(), RunsWorkers: role.RunsWorkers(),
		Titles: titleStore, Audit: s.audit,
		Notify: func(ctx context.Context, title, body, kind, id string) error {
			if err := ownerassembly.Notify(ctx, agentThreadNotice(title, body, kind, id)); err != nil {
				return err
			}
			if n, ok := ownernotice.Liveness(kind, id); ok {
				s.sayOwnerNotice(ctx, n)
			}
			return nil
		},
	})
}
