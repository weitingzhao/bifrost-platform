package server

import (
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
	"context"

)

// startRunSummaries writes each finished run's task summary onto the run
// (verificationassembly.CIRunViewStartSummaries).
func (s *Server) startRunSummaries(ctx context.Context) {
	if s.delivery == nil {
		return
	}
	verificationassembly.CIRunViewStartSummaries(ctx, &s.bus.runHooks, s.delivery.PipelinesNamespace(), s.clusterDynamic)
}
