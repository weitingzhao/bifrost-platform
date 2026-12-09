package server

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/drill"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/registry"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The bus's read routes live in the bus packages (bus/regressions,
// bus/registry, bus/observe, bus/effect, bus/subscribe); this file hands
// them what they stand on.

func (s *Server) busRegressions() coordassembly.BusRegressionsAPI {
	return coordassembly.BusRegressionsAPI{DB: s.bus.db, Who: writerOf}
}

func (s *Server) busPrivilege() coordassembly.BusPrivilegeAPI {
	return coordassembly.BusPrivilegeAPI{DB: s.bus.db, Who: writerOf}
}

func (s *Server) busAcceptance() coordassembly.BusAcceptanceAPI {
	return coordassembly.BusAcceptanceAPI{DB: s.bus.db, Who: writerOf}
}

func (s *Server) busGuardBlocks() coordassembly.BusGuardblockAPI {
	return coordassembly.BusGuardblockAPI{DB: s.bus.db, Who: writerOf}
}

func (s *Server) busObserve() coordassembly.BusObserveHandler {
	return coordassembly.BusObserveHandler{
		Pool:    s.bus.pool.Load,
		Letters: coordassembly.CoordReadLetters,
		Ledger: func(pool *pgxpool.Pool) coordassembly.BusRelayLedger {
			return &coordassembly.BusRelayPGLedger{DB: func() coordassembly.BusRelayTxBeginner { return pool }, EventsAfter: busEventsAfter}
		},
		CursorAt: func(pool *pgxpool.Pool) func(context.Context, time.Time) (coordassembly.BusRelayCursor, error) {
			return coordassembly.BusRelayCursorAt(pool)
		},
		Gate:  s.bus.gate.Load,
		Cache: coordassembly.BusObserveNewCache(time.Minute, 10*time.Minute),
	}
}

func (s *Server) busEffect() coordassembly.BusEffectDeps {
	d := coordassembly.BusEffectDeps{ProblemEvidence: coordassembly.BusEffectProblemEvidence(s.bus.db, drill.Stream), Promql: s.promql, RecordedRuns: coordassembly.BusEffectRecordedRuns(s.bus.db)}
	if s.delivery != nil {
		d.CachedRuns = s.delivery.CachedRunsOf
	}
	if s.recordDB() != nil {
		d.Wakes = func(ctx context.Context, since time.Time) (coordassembly.BusEffectWakes, error) {
			db := s.recordDB()
			if db == nil {
				return coordassembly.BusEffectWakes{}, errors.New("the agent runtime database is not connected")
			}
			w, err := coordassembly.CoordWakes(ctx, db, since)
			return coordassembly.BusEffectWakes{Delivered: w.Delivered, Undeliverable: w.Undeliverable, Acked: w.Acked, AckMedianSecs: w.AckMedianSecs, BySeat: w.BySeat}, err
		}
	}
	return d
}

// handleBusEffect and handleBusNextgen build their deps per request: the
// delivery reader and the record database are set after the routes mount.
func (s *Server) handleBusEffect(w http.ResponseWriter, r *http.Request) {
	s.busEffect().HandleEffect(w, r)
}

func (s *Server) handleBusNextgen(w http.ResponseWriter, r *http.Request) {
	s.busEffect().HandleNextgen(w, r)
}

// earnedReadRoutes: the display routes the run cache's trust is earned on.
func (s *Server) earnedReadRoutes(ctx context.Context) map[string]bool {
	if s.telemetry == nil {
		return nil
	}
	return s.busEffect().EarnedReadRoutes(ctx, deliveryassembly.DeliveryCacheRoutes(), deliveryassembly.DeliveryReadersCompareN())
}

// busRunDetail answers a subscription row's params.detail.
func (s *Server) busRunDetail() coordassembly.BusSubscribeDetail {
	var taskRuns func(ctx context.Context, run, task string) ([]unstructured.Unstructured, error)
	if s.delivery != nil {
		taskRuns = func(ctx context.Context, run, task string) ([]unstructured.Unstructured, error) {
			return s.delivery.UnitTaskRuns(kubemetrics.WithSite(ctx, "bus.detail"), "",
				"tekton.dev/pipelineRun="+run+",tekton.dev/pipelineTask="+task)
		}
	}
	read := coordassembly.BusSubscribeRunDetail(s.busRegressions().OpenDetail, taskRuns)
	return func(ctx context.Context, row registry.Subscription, ev coordassembly.BusSubscribeEvent) (map[string]string, error) {
		values, err := read(ctx, row, ev)
		// A landing's refusal also says what its CI run failed on.
		if refusal := values["refusal"]; refusal != "" {
			values["refusal"] = verificationassembly.RefusalDetail(ctx, s.landingCI(), refusal)
		}
		return values, err
	}
}

// openRegressions is the release context's reader: repo's known regressions
// on main with no fix recorded, newest first.
func (s *Server) openRegressions(ctx context.Context, repo string) ([]deliveryassembly.DeliveryKnownRegression, error) {
	open, err := s.busRegressions().Open(ctx, repo)
	if err != nil {
		return nil, err
	}
	return knownRegressions(open), nil
}

func knownRegressions(open []coordassembly.BusRegressionsRegression) []deliveryassembly.DeliveryKnownRegression {
	out := make([]deliveryassembly.DeliveryKnownRegression, 0, len(open))
	for _, g := range open {
		out = append(out, deliveryassembly.DeliveryKnownRegression{Introduced: g.Introduced, Impact: g.Impact, By: g.By, KnownAt: g.KnownAt.UTC().Format(time.RFC3339)})
	}
	return out
}

// handleRegressionWrite is the report_regression / mark_regression_fixed
// handler (actions_wire.go registers it).
func (s *Server) handleRegressionWrite(fixed bool) http.HandlerFunc {
	return s.busRegressions().HandleWrite(fixed)
}

func (s *Server) promql(ctx context.Context, q string) (map[string]float64, error) {
	if s.telemetry == nil {
		return nil, fmt.Errorf("no Prometheus reader on this platform")
	}
	return s.telemetry.PromQLSum(ctx, q, coordassembly.BusEffectPromqlLabels)
}

// handleBusProblems is GET /api/v1/bus/problems (coordassembly.CoordProblemsRoute).
func (s *Server) handleBusProblems(w http.ResponseWriter, r *http.Request) {
	coordassembly.CoordProblemsRoute{DB: s.recordDB}.ServeHTTP(w, r)
}
