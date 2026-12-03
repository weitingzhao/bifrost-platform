package server

import (
	"context"
	"errors"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"net/http"

	"k8s.io/client-go/kubernetes"

	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/statefile/k8sstate"
)

// run_agentrt_migration (LAW-6): the action and what it does live
// in agentrt/migraterun; this file hands it what it stands on and serves the
// route.

const migrationActionID = deliveryassembly.MigrateActionID

// ownMigrations is what the release policy reads of this platform's own
// environment (deliveryassembly.MigrateOwnSource), from the runtime and release records
// this server wired.
type ownMigrations struct{ s *Server }

func (o ownMigrations) Own(ctx context.Context) (deliveryassembly.PolicyOwnMigrations, error) {
	s := o.s
	return deliveryassembly.MigrateOwnSource{
		Applied: func() (map[int]string, bool, bool) {
			rt := s.agentRuntime
			if rt == nil || rt.schema == nil {
				return nil, false, false
			}
			applied, ok := rt.schema.Applied()
			return applied, ok, true
		},
		Env: func() string { return s.agentRuntime.env },
		Pipeline: func(lane, env string) (string, bool, error) {
			if s.releases == nil || s.releases.Service() == nil {
				return "", false, errors.New("the release records are not wired")
			}
			pipeline, ok := s.releases.Service().PipelineOf(lane, env)
			return pipeline, ok, nil
		},
	}.Own(ctx)
}

// migrationErrors are the owner domain's classes of error and the identity of
// the approval run, as the migration action says them.
var migrationErrors = deliveryassembly.MigrateErrors{
	Transient: ownerassembly.ActionsTransient, Uncertain: ownerassembly.ActionsUncertain,
	ClassifyCreate: ownerassembly.ActionsClassifyCreate, Identity: ownerassembly.ActionsIdentityAnnotations,
}

func (s *Server) migrationRunner() (*deliveryassembly.MigrateRunner, error) {
	if s.releasePolicy == nil || s.delivery == nil || s.cluster == nil || s.releases == nil || s.releases.Service() == nil || s.agentRuntime == nil {
		return nil, errors.New("the release policy, delivery, cluster or agent runtime is not wired on this platform")
	}
	facts := s.delivery.PolicyFacts()
	return &deliveryassembly.MigrateRunner{
		Env: s.agentRuntime.env, Namespace: k8sstate.Namespace(),
		State: s.releasePolicy.PendingMigrations, Source: s.releasePolicy.SourcePipeline,
		Records: s.releases.Service().List, MainHead: facts.MainHead, FileAt: facts.FileAt,
		Kube: func() (kubernetes.Interface, error) {
			cs, _, err := s.cluster.Service().KubernetesClient()
			return cs, err
		},
		PodLog: deliveryassembly.MigratePodLog,
		Wait:   deliveryassembly.MigrateDefaultWait, Poll: deliveryassembly.MigrateDefaultPoll,
		Errors: migrationErrors,
	}, nil
}

// runAgentrtMigration is the action's executor: after the Owner approved the
// card, and behind the direct route when the signed policy covers the call.
func (s *Server) runAgentrtMigration(ctx context.Context, params map[string]any) (any, error) {
	m, err := s.migrationRunner()
	if err != nil {
		return nil, err
	}
	return m.Run(ctx, text(params["commit"]))
}

// migrateBeforeProd is the delivery's step before a platform PROD run
// (deliveryassembly.MigrateBeforeProd).
func (s *Server) migrateBeforeProd(ctx context.Context, commit string) {
	if s.releasePolicy == nil {
		return
	}
	deliveryassembly.MigrateBeforeProd{Pending: s.releasePolicy.PendingMigrations, Evaluate: s.releasePolicy.Evaluate, Run: s.runAgentrtMigration}.Prepare(ctx, commit)
}

// handleAgentrtMigration is POST /api/v1/agentrt/migrations/run {commit}
// (deliveryassembly.MigrateRoute).
func (s *Server) handleAgentrtMigration(w http.ResponseWriter, r *http.Request) {
	deliveryassembly.MigrateRoute{Runner: s.migrationRunner, IsUncertain: ownerassembly.ActionsIsUncertain, IsTransient: ownerassembly.ActionsIsTransient}.ServeHTTP(w, r)
}
