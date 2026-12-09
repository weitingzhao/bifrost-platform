package server

import (
	"context"
	"fmt"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
)

// mountOwner hands the owner domain's routes (owner/assembly, since
// 2026-11-19) what the platform lends them: the gates and the handlers
// server answers with.
func (s *Server) mountOwner(r chi.Router) {
	ownerassembly.Mount(r, ownerassembly.Gates{
		Viewer:   s.auth.Require(actuation.RoleViewer),
		Reporter: s.auth.Require(actuation.RoleReporter),
		Operator: s.auth.Require(actuation.RoleOperator),
		Guard:    s.guard,
	}, ownerassembly.Handlers{
		Governance:       s.agentgovernance,
		ApprovalReadings: s.handleApprovalReadings,
		Waits: ownerassembly.ApprovalWaitsRoute{
			Approvals: func() ([]ownerassembly.ApprovalsApproval, error) {
				if s.approvals == nil {
					return nil, nil
				}
				return s.approvals.Observations()
			},
			Questions: s.questionRuntime.RetainedQuestions,
			SeatOf: func(session string) string {
				if s.seatOf == nil {
					return ""
				}
				st, _ := s.seatOf(session)
				return st.Seat
			},
			// Each seat's latest status, in the window the seats page reads,
			// as plain data: the coordination desk's record stays its own.
			Seats: func() ([]ownerassembly.ApprovalSeatWait, error) {
				db := s.recordDB()
				if db == nil {
					return nil, nil
				}
				ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
				defer cancel()
				recs, err := coordassembly.CoordSeatStatuses(ctx, db, time.Now().Add(-coordassembly.CoordAPISeatStatusWindow))
				if err != nil {
					return nil, err
				}
				seen := map[string]bool{}
				var out []ownerassembly.ApprovalSeatWait
				for _, r := range recs { // newest first: a seat's first is its latest
					if seen[r.Seat] || r.Problem != "" {
						seen[r.Seat] = true
						continue
					}
					seen[r.Seat] = true
					sw := ownerassembly.ApprovalSeatWait{Seat: r.Seat, WaitingOn: r.WaitingOn}
					if r.Wait != nil {
						sw.HasWait, sw.What, sw.Since, sw.MaxMinutes, sw.EscalateTo = true, r.Wait.What, r.Wait.Since, r.Wait.MaxMinutes, r.Wait.EscalateTo
					}
					out = append(out, sw)
				}
				return out, nil
			},
		}.ServeHTTP,
		// The cards as the event ledger last saw them, and the seat each
		// requester sits as from the roster the map keeps.
		RecordRows: ownerassembly.ApprovalRecordsCompareRoute{DB: s.recordDB,
			Approvals: func() (map[string]string, error) {
				if s.approvals == nil {
					return map[string]string{}, nil
				}
				return ownerassembly.ApprovalRecordsApprovalStatuses(s.approvals.Observations)()
			},
			Questions: func() (map[string]string, error) {
				if s.questionRuntime == nil || s.questionRuntime.Svc == nil {
					return map[string]string{}, nil
				}
				return ownerassembly.ApprovalRecordsQuestionStatuses(s.questionRuntime.Svc.Observations)()
			}}.ServeHTTP,
		WallBlocks: ownerassembly.ApprovalBlocksRoute{
			Facts: func(since time.Time) ([]ownerassembly.ApprovalBlockFact, error) {
				db := s.recordDB()
				if db == nil {
					return nil, fmt.Errorf("no event ledger")
				}
				ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
				defer cancel()
				tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
				if err != nil {
					return nil, err
				}
				defer func() { _ = tx.Rollback(ctx) }()
				rows, err := eventlog.LatestByKey(ctx, tx, "approval_seen", "approval", since)
				if err != nil {
					return nil, err
				}
				out := make([]ownerassembly.ApprovalBlockFact, 0, len(rows))
				for _, r := range rows {
					if f, ok := ownerassembly.ApprovalBlockFactOfBody(r.Body); ok {
						out = append(out, f)
					}
				}
				return out, nil
			},
			SeatOf: func() (func(string) string, error) {
				bySession := map[string]string{}
				for _, st := range s.catalogScanner().Seats().Seats {
					if st.Thread != "" {
						bySession[strings.TrimPrefix(st.Thread, "thread:")] = st.Seat
					}
				}
				return func(requester string) string { return bySession[requester] }, nil
			},
		}.ServeHTTP,
		RecordDB:       s.recordDB,
		Instruments:    s.handleInstruments,
		PlanGet:        s.handlePlanGet,
		Plan:           s.handlePlan,
		Apply:          s.handleApply,
		CreateJob:      s.handleCreateJob,
		DeleteFinished: s.handleDeleteFinished,
		Probe:          s.handleProbe,
	})
	// Console web push (the home-screen app's notifications): admin only,
	// since a subscribed device receives every Owner page.
	r.Group(func(r chi.Router) {
		r.Use(s.auth.Require(actuation.RoleAdmin))
		for route, relay := range notice.WebPushPaths {
			method, path, _ := strings.Cut(route, " ")
			r.Method(method, path, notice.WebPushProxy(relay))
		}
	})
}

// wireWorkActions hands the owner's action wiring (owner/assembly, since
// 2026-11-19) what it asks of this process and of the delivery domain: the
// daemon's replicas, the D10 paths, delivery's copy of the policy and its
// mirror sync, the cluster's clients. Lines of New until 2026-11-16.
func (srv *Server) wireWorkActions(cfg *config.Config, clusterH *cluster.Handler) {
	srv.work = ownerassembly.WireWorkActions(ownerassembly.Work{
		ConfigDir:      cfg.ConfigDir(),
		DaemonReplicas: srv.lookupDaemonReplicas,
		D10Paths:       srv.d10Paths,
		OnPolicy:       srv.deliveryMirrorPolicy,
		Sync: func(ctx context.Context, repo, commit string) error {
			res, err := srv.delivery.SyncOne(ctx, repo, commit)
			if err != nil {
				return err
			}
			if !res.Present {
				if res.Error != "" {
					return fmt.Errorf("%s", res.Error)
				}
				return fmt.Errorf("mirror commit is not present")
			}
			return nil
		},
		Cluster: clusterH.Service(),
		Audit:   srv.audit,
	})
}

// deliveryMirrorPolicy hands delivery's mirror sync the owner's loaded policy
// through delivery.MirrorPolicy. A nil policy stays a nil interface, so
// delivery still refuses every sync with its own words rather than calling
// the policy's method on a nil pointer.
func (srv *Server) deliveryMirrorPolicy(p *ownerassembly.ActuationPolicy) {
	if p == nil {
		srv.delivery.SetPolicy(nil)
		return
	}
	srv.delivery.SetPolicy(p)
}
