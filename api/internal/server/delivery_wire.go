package server

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/go-chi/chi/v5"
	"k8s.io/client-go/dynamic"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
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
	queueGet := deliveryassembly.ViewCachedGet(func(ctx context.Context, path string, limit int64) ([]byte, error) {
		if s.delivery == nil {
			return nil, errors.New("the delivery service is not connected")
		}
		s.unitTreesOf()
		return s.unitTrees.Get(ctx, path, limit)
	}, 20*time.Second, 1024, time.Now)
	ledgerRuns := func(ctx context.Context, commits []string) ([]deliveryassembly.ViewRun, error) {
		db := s.recordDB()
		if db == nil {
			return nil, errors.New("the evidence ledger is not connected")
		}
		return deliveryassembly.ReadingsReadCommitsRuns(ctx, db, commits)
	}
	// The shippable read asks the policy what policy-check
	// (handleReleasePolicyCheck) answers for the same request: the action's
	// own Extract and tier, then the engine's Check. Read when called: the
	// policy is wired after the routes are mounted.
	shippablePolicy := func(ctx context.Context, pipeline, revision, who string, params map[string]string) (deliveryassembly.PolicyCheckAnswer, error) {
		const id = "start_pipeline_run"
		if s.releasePolicy == nil {
			return deliveryassembly.PolicyCheckAnswer{}, errors.New("the release policy is not wired")
		}
		act, ok := ownerassembly.ActionsByID(id)
		if !ok {
			return deliveryassembly.PolicyCheckAnswer{}, errors.New(id + " is not in the action catalog")
		}
		body := map[string]any{"name": pipeline, "revision": revision, "params": params}
		if who != "" {
			body["who"] = who
		}
		raw, err := json.Marshal(body)
		if err != nil {
			return deliveryassembly.PolicyCheckAnswer{}, err
		}
		request, err := act.Extract(nil, raw)
		if err != nil {
			return deliveryassembly.PolicyCheckAnswer{}, err
		}
		tier := act.TierOf(ctx, request)
		return s.releasePolicy.Check(ctx, id, deliveryassembly.PolicyTier(tier), tier.NeedsApproval(), pipeline, request), nil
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
		ProdJudgements:       deliveryassembly.HeadProdJudgementsRoute{DB: s.recordDB},
		CicdDrift:            deliveryassembly.DriftRoute{DB: s.recordDB},
		ReadyQueue: deliveryassembly.APIReadyQueueRoute{
			Repos: deliveryassembly.APILandingReposFromCluster(func() (dynamic.Interface, error) {
				if s.cluster == nil || s.delivery == nil {
					return nil, errors.New("the cluster is not connected")
				}
				return s.clusterDynamic()
			}, func() string { return s.delivery.PipelinesNamespace() }, time.Now),
			Get:   queueGet,
			Runs:  ledgerRuns,
			Cache: &deliveryassembly.APIReadyCache{Keep: true},
			Live: func(ctx context.Context, pipeline string) ([]deliveryassembly.ViewLiveRun, error) {
				w := s.headWorldOf()
				if w == nil {
					return nil, errors.New("the delivery service or the evidence ledger is not connected")
				}
				return w.LiveRuns(ctx, pipeline)
			},
		},
		Unreleased: deliveryassembly.HeadUnreleasedRoute{RepoOK: giteaName.MatchString, World: s.headWorldOf,
			Recorded: func() *deliveryassembly.HeadRecorded { return deliveryassembly.HeadRecordsOf(s.releases) },
			Get:      queueGet, Landings: ledgerRuns, Share: &deliveryassembly.HeadShared{TTL: 15 * time.Second}},
		Shippable: deliveryassembly.HeadShippableRoute{World: s.headWorldOf, Get: queueGet, Policy: shippablePolicy},
	})
}
