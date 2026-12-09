package server

import (
	"context"
	"errors"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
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
	s.agentThreads.UseAccounts(func() map[string]string {
		seats := s.catalogScanner().Seats().Seats
		rows := make([]lineageassembly.SeatRow, 0, len(seats))
		for _, st := range seats {
			rows = append(rows, lineageassembly.SeatRow{Thread: st.Thread, Account: st.Account, Liaison: st.Via == "liaison"})
		}
		return lineageassembly.AccountsBySession(rows)
	})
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
			if n, ok := coordassembly.BusOwnernoticeLiveness(kind, id); ok {
				s.sayOwnerNotice(ctx, n)
			}
			return nil
		},
	})
}
