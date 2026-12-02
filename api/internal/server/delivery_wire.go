package server

import (
	"context"
	"errors"
	"time"

	"github.com/go-chi/chi/v5"
	"k8s.io/client-go/dynamic"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/cicddrift"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/headrelease"
)

// mountDelivery hands the delivery domain's routes (delivery/assembly, since
// 2026-11-19) what the platform lends them: the gates, the domain's handlers
// server holds, and the answers server gives (the release policy's among
// them, release_policy_wire.go).
func (s *Server) mountDelivery(r chi.Router) {
	// The ready queue and the unreleased list read Gitea through one cache
	// (20 s), so a page refreshed every few seconds does not read it each
	// time; the recorded runs from the evidence ledger; the runs under way
	// from the cluster. Each is read when a request comes: the platform
	// connects them after the routes are mounted.
	queueGet := deliveryview.CachedGet(func(ctx context.Context, path string, limit int64) ([]byte, error) {
		if s.delivery == nil {
			return nil, errors.New("the delivery service is not connected")
		}
		s.unitTreesOf()
		return s.unitTrees.Get(ctx, path, limit)
	}, 20*time.Second, 1024, time.Now)
	ledgerRuns := func(ctx context.Context, commits []string) ([]deliveryview.Run, error) {
		db := s.recordDB()
		if db == nil {
			return nil, errors.New("the evidence ledger is not connected")
		}
		return deliveryreadings.ReadCommitsRuns(ctx, db, commits)
	}
	deliveryassembly.Mount(r, deliveryassembly.Gates{
		Viewer:   s.auth.Require(actuation.RoleViewer),
		Operator: s.auth.Require(actuation.RoleOperator),
		Admin:    s.auth.Require(actuation.RoleAdmin),
		Guard:    s.guard,
	}, deliveryassembly.Handlers{
		Pipelines:            s.delivery,
		GitOps:               s.deliveryA.GitOps,
		Releases:             s.releases,
		ReleasePolicy:        s.handleReleasePolicy,
		ReleasePolicyCheck:   s.handleReleasePolicyCheck,
		ReleasePolicyInstall: s.handleReleasePolicyInstall,
		ReleasePolicyStage:   s.handleReleasePolicyStage,
		ReleaseFreeze:        s.handleReleaseFreeze,
		ReleaseUnfreeze:      s.handleReleaseUnfreeze,
		Released:             s.handleReleased,
		ReleaseContext:       s.handleReleaseContext,
		AgentrtMigration:     s.handleAgentrtMigration,
		ProdJudgements:       headrelease.ProdJudgementsRoute{DB: s.recordDB},
		CicdDrift:            cicddrift.Route{DB: s.recordDB},
		ReadyQueue: deliveryapi.ReadyQueueRoute{
			Repos: deliveryapi.LandingReposFromCluster(func() (dynamic.Interface, error) {
				if s.cluster == nil || s.delivery == nil {
					return nil, errors.New("the cluster is not connected")
				}
				return s.clusterDynamic()
			}, func() string { return s.delivery.PipelinesNamespace() }, time.Now),
			Get:  queueGet,
			Runs: ledgerRuns,
			Live: func(ctx context.Context, pipeline string) ([]deliveryview.LiveRun, error) {
				w := s.headWorldOf()
				if w == nil {
					return nil, errors.New("the delivery service or the evidence ledger is not connected")
				}
				return w.LiveRuns(ctx, pipeline)
			},
		},
		Unreleased: headrelease.UnreleasedRoute{RepoOK: giteaName.MatchString, World: s.headWorldOf,
			Recorded: func() *headrelease.Recorded { return headrelease.RecordsOf(s.releases) },
			Get:      queueGet, Landings: ledgerRuns},
	})
}
