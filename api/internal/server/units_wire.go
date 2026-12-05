package server

import (
	"context"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
)

// Units as the platform runs them live in unitexec (the plan's dispatch, the
// receiving pass, the evidence-request route) and unitwatch (the daily run);
// this file hands them the cluster, Gitea's trees and the ledger.

type unitTreesFunc = verificationassembly.UnitExecTreesFunc

func (s *Server) unitClusterOf() verificationassembly.UnitExecCluster {
	return verificationassembly.UnitExecFuncCluster{
		ListFn: func(ctx context.Context, label, selector string) ([]map[string]any, error) {
			items, err := s.delivery.UnitTaskRuns(kubemetrics.WithSite(ctx, "units.dispatch"), label, selector)
			if err != nil {
				return nil, err
			}
			out := make([]map[string]any, 0, len(items))
			for _, item := range items {
				out = append(out, item.Object)
			}
			return out, nil
		},
		CreateFn: s.delivery.CreateUnitTaskRun,
	}
}

func (s *Server) unitTreesOf() unitTreesFunc {
	s.unitTreesOnce.Do(func() {
		s.unitTrees = &gitread.Trees{Access: gitAccess(s.delivery.GiteaAccess), Client: &http.Client{Timeout: 20 * time.Second}}
	})
	return verificationassembly.UnitExecGiteaTrees(s.unitTrees)
}

// placedUnitConfig is the dispatch configuration with the node the units go to
// now, read from the node profiles.
func (s *Server) placedUnitConfig(ctx context.Context) (verificationassembly.UnitExecConfig, error) {
	return verificationassembly.UnitExecPlacedConfig(ctx, s.delivery.PipelinesNamespace(), computeassembly.PlacementHostIDLabel,
		func(ctx context.Context) (string, string, bool) {
			p, measured := s.delivery.PlaceTask(ctx, deliveryassembly.DeliveryUnitTask)
			return p.Node, p.Why, measured
		})
}

// unitRunsSource has the controller record finished unit tasks at its pipeline
// interval; nil without delivery.
func (s *Server) unitRunsSource() func(context.Context) error {
	if s.delivery == nil {
		return nil
	}
	return verificationassembly.UnitExecRunsSource(verificationassembly.UnitExecRunsDeps{
		DB:        s.recordDB,
		Trees:     s.unitTreesOf,
		Cluster:   s.unitClusterOf,
		Namespace: s.delivery.PipelinesNamespace,
		Placed:    s.placedUnitConfig,
	})
}

// unitsDailySource is the controller's daily unit run; nil without delivery.
func (s *Server) unitsDailySource() func(context.Context) error {
	if s.delivery == nil {
		return nil
	}
	return verificationassembly.UnitWatchDailySource(verificationassembly.UnitWatchDailyDeps{
		Head:        s.giteaMainHead,
		FirstParent: s.giteaFirstParent,
		DB:          s.recordDB,
		Trees:       s.unitTreesOf,
		Cluster:     s.unitClusterOf,
		Namespace:   s.delivery.PipelinesNamespace,
		Placed:      s.placedUnitConfig,
	})
}

func (s *Server) handleUnitEvidenceRequest(w http.ResponseWriter, r *http.Request) {
	verificationassembly.UnitExecEvidenceRoute{
		RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.UnitExecEvidenceSources, bool) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil || s.delivery == nil {
				return verificationassembly.UnitExecEvidenceSources{}, false
			}
			return verificationassembly.UnitExecEvidenceSources{DB: s.agentRuntime.api.DB, Trees: s.unitTreesOf(), Cluster: s.unitClusterOf(),
				Namespace: s.delivery.PipelinesNamespace()}, true
		},
		Placed: s.placedUnitConfig,
	}.ServeHTTP(w, r)
}

// giteaFirstParent is the first parent of a commit as Gitea has it
// (gitread.Trees.FirstParent).
func (s *Server) giteaFirstParent(ctx context.Context, repo, commit string) (string, error) {
	s.unitTreesOf()
	return s.unitTrees.FirstParent(ctx, repo, commit)
}
