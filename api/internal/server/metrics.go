package server

import (
	"context"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/readerseen"
	coordassembly "github.com/weitingzhao/bifrost-platform/api/internal/coordination/assembly"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/kubemetrics"
	lineageassembly "github.com/weitingzhao/bifrost-platform/api/internal/lineage/assembly"
	tenantassembly "github.com/weitingzhao/bifrost-platform/api/internal/tenant/assembly"
	"net/http"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/gatecluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/relay"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/maintainer"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
	verificationassembly "github.com/weitingzhao/bifrost-platform/api/internal/verification/assembly"
)

// /metrics is every part's own exposition, in order; each part writes itself.

func (s *Server) handleMetrics(w http.ResponseWriter, r *http.Request) {
	var b strings.Builder
	// Workers is scraped for its own process series and the maintainer gauges.
	// Plugin health is already on platform-api's ServiceMonitor; probing again
	// from workers doubles that cost.
	if config.CurrentRole() != config.RoleWorkers {
		s.writePluginMetrics(&b, r)
	}
	maintainer.Write(&b)
	actuation.WriteAuthLoaded(&b, s.authLoaded)
	if s.releasePolicy != nil {
		ctx, cancel := context.WithTimeout(r.Context(), tenantassembly.PluginMetricsProbeTimeout)
		s.releasePolicy.Status(ctx)
		cancel()
	}
	// The daily full CI's gauge and the controller's records counts: only
	// the process whose controller runs the full CI (workers, PROD) has it.
	var full *verificationassembly.FullCIFullCI
	if s.agentRuntime != nil {
		full = s.agentRuntime.fullCI.Load()
	}
	verificationassembly.WriteMetrics(&b, full)
	deliveryassembly.PolicyWriteMetrics(&b)
	lineageassembly.WriteThreadMetrics(&b)
	relay.WriteMetrics(&b)
	gatecluster.WriteMetrics(&b)
	deliveryassembly.DeliveryWriteBusReaderMetrics(&b)
	readerseen.WriteMetrics(&b)
	coordassembly.SaidStreamWriteMetrics(&b)
	kubemetrics.Write(&b)
	s.httpMetrics.Write(&b)
	httpmetrics.WriteRuntime(&b)
	w.Header().Set("Content-Type", "text/plain; version=0.0.4; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte(b.String()))
}

func (s *Server) pluginProbeFns() []func(context.Context) probe.PluginHealth {
	if s.pluginProbes != nil {
		return s.pluginProbes
	}
	return s.tenant.PluginProbes()
}

func (s *Server) writePluginMetrics(b *strings.Builder, r *http.Request) {
	tenantassembly.PluginMetricsWrite(r.Context(), b, s.pluginProbeFns())
}
