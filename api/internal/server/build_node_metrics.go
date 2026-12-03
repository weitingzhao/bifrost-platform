package server

import (
	"context"
	"fmt"
	computeassembly "github.com/weitingzhao/bifrost-platform/api/internal/compute/assembly"
)

// buildNodeMetrics hands build placement the node metrics (computeassembly.PlacementPromNodeMetrics
// reads them) from this platform's Prometheus reader.
func (s *Server) buildNodeMetrics(ctx context.Context) (map[string]computeassembly.PlacementNodeMetrics, error) {
	if s.telemetry == nil {
		return nil, fmt.Errorf("no Prometheus reader on this platform")
	}
	return s.nodeLatency.Read(ctx, s.telemetry.PromQL)
}
