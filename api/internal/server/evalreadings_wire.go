package server

import (
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"context"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"

	"github.com/weitingzhao/bifrost-platform/api/internal/telemetry"
)

// evalProm lends the evaluation readout an instant PromQL query against the
// default cluster's Prometheus; nil when none is configured.
func (s *Server) evalProm() coordassembly.EvalProm {
	if s.cfg == nil {
		return nil
	}
	entry := s.cfg.DefaultCluster()
	if entry == nil || entry.PrometheusURL() == "" {
		return nil
	}
	client := telemetry.NewClient(entry.PrometheusURL())
	return func(ctx context.Context, expr string) ([]coordassembly.EvalSample, error) {
		points, err := client.QueryInstant(ctx, expr)
		if err != nil {
			return nil, err
		}
		out := make([]coordassembly.EvalSample, 0, len(points))
		for _, p := range points {
			out = append(out, coordassembly.EvalSample{Labels: p.Labels, Value: p.Value})
		}
		return out, nil
	}
}

// evalFailedTasks lends the evaluation readout the failed tasks and tests of a CI run,
// read from the evidence ledger through the verification domain's public read
// (verificationassembly.EvidenceFailedTasks).
func (s *Server) evalFailedTasks(ctx context.Context, repo, uid string) (tasks, tests []string, err error) {
	return verificationassembly.EvidenceFailedTasks(ctx, s.recordDB(), repo, uid)
}

// evalUnitInstalls is verification's read of the unit runs, for the readout's
// ci_unit_install_* readings.
var evalUnitInstalls = verificationassembly.EvidenceUnitInstalls
