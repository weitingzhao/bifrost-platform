package server

import (
	"context"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"net/http"
	"os"
	"time"
)

// wireExternalRecords supplies bounded, read-only lists for durable backfill.
func (s *Server) wireExternalRecords(src *verificationassembly.ControllerSources) {
	src.Questions = s.questionRuntime.Observations()
	if s.approvals != nil {
		src.Approvals = ownerassembly.ApprovalFactsBackfill(s.approvals.Observations)
	}
	src.UnitRuns = s.unitRunsSource()
	src.UnitsDaily = s.unitsDailySource()
	if s.delivery != nil && os.Getenv("AGENTRT_ENV") == "prod" {
		// One platform chooses: PROD, as it is PROD that starts the deliveries.
		src.CINode = s.delivery.PublishCINode
	}
	src.HeadRelease = s.bus.head.Serial(s.headReleaseSource())
	if s.delivery != nil {
		src.CommitTree = giteaCommitTree(s.delivery.GiteaAccess, &http.Client{Timeout: 10 * time.Second})
		src.RunFailure = func(ctx context.Context, run string) ([]string, []string, string, error) {
			failed, err := s.delivery.RunFailedTasks(kubemetrics.WithSite(ctx, "records"), run)
			if err != nil {
				return nil, nil, "", err
			}
			tasks, tests, class := runFailure(failed)
			return tasks, tests, class, nil
		}
		src.PipelineRun = func(ctx context.Context, name string) (seenfacts.PipelineRun, bool, error) {
			item, ok, err := s.delivery.PipelineRunObservation(kubemetrics.WithSite(ctx, "records"), name)
			if err != nil || !ok {
				return seenfacts.PipelineRun{}, false, err
			}
			f, ok := verificationassembly.RunFactsPipelineRun(item)
			return f, ok, nil
		}
		src.PipelineRuns = func(ctx context.Context) ([]seenfacts.PipelineRun, error) {
			items, err := s.delivery.PipelineRunObservations(kubemetrics.WithSite(ctx, "records"))
			if err != nil {
				return nil, err
			}
			var out []seenfacts.PipelineRun
			for _, item := range items {
				if f, ok := verificationassembly.RunFactsPipelineRun(item); ok {
					out = append(out, f)
				}
			}
			return out, nil
		}
	}
}

// runFailure adapts delivery observations to the CI failure projection.
func runFailure(failed []deliveryassembly.DeliveryFailedTask) (tasks, tests []string, class string) {
	var observations []verificationassembly.CIRunViewFailedTask
	for _, f := range failed {
		observations = append(observations, verificationassembly.CIRunViewFailedTask{Task: f.Task, Tests: f.Tests, NamesTests: f.NamesTests, Killed: f.Killed})
	}
	return verificationassembly.CIRunViewFailure(observations)
}
