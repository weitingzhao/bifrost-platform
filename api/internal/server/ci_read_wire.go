package server

import (
	"context"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"log/slog"
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// The CI read routes live in the verification packages (cidomains for
// /ci/domains and /ci/changes, ciscore for /ci/scorecard, evidence for
// /evidence/commit and /units/plan, fullci for /units/full-ci/check); this
// file hands them what they stand on: the names a request may carry, Gitea's
// reads, the cluster, the ledger.

func (s *Server) handleEvidenceCommit(w http.ResponseWriter, r *http.Request) {
	verificationassembly.EvidenceCommitRoute{
		RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.EvidenceCommitSources, bool) {
			main := mainHead(nil)
			if m := s.agentRuntimeMains(); m != nil {
				main = s.mainOf("evidence", m)
			}
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil || s.delivery == nil || main == nil {
				return verificationassembly.EvidenceCommitSources{}, false
			}
			return verificationassembly.EvidenceCommitSources{DB: s.agentRuntime.api.DB, Tree: giteaCommitTree(s.delivery.GiteaAccess, &http.Client{Timeout: 10 * time.Second}), Main: main}, true
		},
	}.ServeHTTP(w, r)
}

func (s *Server) handleUnitPlan(w http.ResponseWriter, r *http.Request) {
	verificationassembly.EvidencePlanRoute{
		RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.EvidencePlanSources, bool) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil || s.delivery == nil {
				return verificationassembly.EvidencePlanSources{}, false
			}
			return verificationassembly.EvidencePlanSources{DB: s.agentRuntime.api.DB, Trees: s.unitTreesOf()}, true
		},
	}.ServeHTTP(w, r)
}

func (s *Server) handleUnitFullCICheck(w http.ResponseWriter, r *http.Request) {
	verificationassembly.FullCICheckRoute{
		RepoOK: giteaName.MatchString, RunOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.FullCISources, bool) {
			if s.cluster == nil || s.delivery == nil {
				return verificationassembly.FullCISources{}, false
			}
			s.unitTreesOf()
			return verificationassembly.FullCICheckSources(s.landingCI(), verificationassembly.FullCIFirstParentsFrom(s.unitTrees.Get)), true
		},
	}.ServeHTTP(w, r)
}

func (s *Server) handleCIScorecard(w http.ResponseWriter, r *http.Request) {
	verificationassembly.CIScoreRoute{Cache: &s.ciScorecardKept, Source: func() (verificationassembly.CIScoreSource, bool) {
		if s.cluster == nil || s.delivery == nil {
			return verificationassembly.CIScoreSource{}, false
		}
		return s.ciScoreSourceOf(), true
	}}.ServeHTTP(w, r)
}

func (s *Server) ciScoreSourceOf() verificationassembly.CIScoreSource {
	return verificationassembly.CIScoreSource{
		Runs: s.delivery.PipelineRunsOf,
		Tasks: func(ctx context.Context, selector string) ([]unstructured.Unstructured, error) {
			return s.delivery.UnitTaskRuns(ctx, "", selector)
		},
		Declaration: func(ctx context.Context, repo string) verificationassembly.CIScoreDeclaration {
			return s.ciScorecardKept.Declaration(ctx, repo, s.mainHead, s.unitTreesOf())
		},
		Cleanup: func(ctx context.Context) (time.Time, error) {
			client, _, err := s.cluster.Service().KubernetesClient()
			if err != nil {
				return time.Time{}, err
			}
			return verificationassembly.CIScoreLastCleanup(ctx, client, s.delivery.PipelinesNamespace())
		},
		Pipeline: s.delivery.PipelineObject,
		Registry: func() verificationassembly.CIScoreRegistry {
			doc := s.catalogScanner().Repositories()
			reg := verificationassembly.CIScoreRegistry{Measured: doc.Measured, Note: doc.Note}
			for _, r := range doc.Rows {
				reg.Rows = append(reg.Rows, verificationassembly.CIScoreRegistryRow{Name: r.Name, Tier: r.Tier, Ready: r.Ready != nil && *r.Ready})
			}
			return reg
		},
	}
}

func (s *Server) ciDomainsRoute() verificationassembly.CIDomainsRoute {
	return verificationassembly.CIDomainsRoute{Cache: &s.ciDomainsKept, RepoOK: giteaName.MatchString, Source: func() (verificationassembly.CIDomainsSource, bool) {
		if s.delivery == nil {
			return verificationassembly.CIDomainsSource{}, false
		}
		return s.ciDomainsSourceOf(), true
	}}
}

func (s *Server) handleCIDomains(w http.ResponseWriter, r *http.Request) {
	s.ciDomainsRoute().HandleDomains(w, r)
}

func (s *Server) handleCIChanges(w http.ResponseWriter, r *http.Request) {
	s.ciDomainsRoute().HandleChanges(w, r)
}

func (s *Server) ciDomainsSourceOf() verificationassembly.CIDomainsSource {
	tree := s.unitTreesOf()
	return verificationassembly.CIDomainsSource{Head: s.mainHead, Tree: tree, Files: verificationassembly.CIDomainsChangedFilesFrom(s.unitTrees.Get), CommitOK: commitID.MatchString}
}

// ciDomainsAhead reads the domain graph of each repository the scorecard knows
// before anybody asks (verificationassembly.CIDomainsCache.ReadAhead).
func (s *Server) ciDomainsAhead(ctx context.Context) {
	if s.delivery == nil {
		return
	}
	repos := make([]string, 0, len(verificationassembly.CIScoreRepos))
	for _, r := range verificationassembly.CIScoreRepos {
		repos = append(repos, r.Repo)
	}
	s.ciDomainsKept.ReadAhead(ctx, repos, s.ciDomainsSourceOf)
}

// wireEvidenceGate makes the ledger the delivery service's CI reader and
// returns it; nil when this process has no delivery service. The database is
// read when asked: before it connects, or without one, the answer is an error.
func (s *Server) wireEvidenceGate() deliveryassembly.DeliveryCIReader {
	if s.delivery == nil {
		return nil
	}
	// Strict: this reader is the release policy's ci_succeeded.
	reader := verificationassembly.EvidenceLedgerCIStrict(func() eventlog.DB {
		if s.agentRuntime == nil || s.agentRuntime.api == nil {
			return nil
		}
		return s.agentRuntime.api.DB
	}, giteaCommitTree(s.delivery.GiteaAccess, &http.Client{Timeout: 10 * time.Second}))
	s.delivery.SetCIReader(reader)
	slog.Info("evidence gate: CI is read from the evidence ledger")
	return reader
}

func (s *Server) handleEvidenceCI(w http.ResponseWriter, r *http.Request) {
	verificationassembly.EvidenceCIRoute{
		RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.EvidenceCISources, bool) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil || s.delivery == nil {
				return verificationassembly.EvidenceCISources{}, false
			}
			return verificationassembly.EvidenceCISources{DB: s.agentRuntime.api.DB, Tree: giteaCommitTree(s.delivery.GiteaAccess, &http.Client{Timeout: 10 * time.Second})}, true
		},
	}.ServeHTTP(w, r)
}

func (s *Server) handleUnitScope(w http.ResponseWriter, r *http.Request) {
	verificationassembly.EvidenceScopeRoute{
		RepoOK: giteaName.MatchString, CommitOK: commitID.MatchString,
		Sources: func() (verificationassembly.EvidenceScopeSources, bool) {
			if s.agentRuntime == nil || s.agentRuntime.api == nil || s.agentRuntime.api.DB == nil || s.delivery == nil {
				return verificationassembly.EvidenceScopeSources{}, false
			}
			return verificationassembly.EvidenceScopeSources{DB: s.agentRuntime.api.DB,
				Tree:  giteaCommitTree(s.delivery.GiteaAccess, &http.Client{Timeout: 10 * time.Second}),
				Trees: s.unitTreesOf()}, true
		},
	}.ServeHTTP(w, r)
}
