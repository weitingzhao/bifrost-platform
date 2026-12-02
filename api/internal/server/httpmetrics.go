package server

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/httpmetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/mcp"
)

// HTTP observations belong to the shared foundation; server only wires them.
type httpMetrics = httpmetrics.Metrics

// MCP tool calls are counted by the catalog's names; anything else is "other".
func newHTTPMetrics() *httpMetrics {
	m := httpmetrics.New()
	m.SetMCPTools(mcp.ToolNames())
	return m
}
