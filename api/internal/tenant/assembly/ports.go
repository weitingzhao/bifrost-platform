package assembly

// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/dataclone"
	"github.com/weitingzhao/bifrost-platform/api/internal/ibgateway"
	"github.com/weitingzhao/bifrost-platform/api/internal/marketdata"
	"github.com/weitingzhao/bifrost-platform/api/internal/telemetry/pluginmetrics"
	"github.com/weitingzhao/bifrost-platform/api/internal/tenant/appreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/tenant/husbandry/checklistview"
	"github.com/weitingzhao/bifrost-platform/api/internal/topology"
)

// From dataclone.
type DataCloneHandler = dataclone.Handler

// From ibgateway.
type IBGatewayHandler = ibgateway.Handler

// From marketdata.
type MarketDataHandler = marketdata.Handler

// From pluginmetrics.
const PluginMetricsProbeTimeout = pluginmetrics.ProbeTimeout

var PluginMetricsWrite = pluginmetrics.Write

// From appreadings.
var AppReadingsEvalApplicationsDomain = appreadings.EvalApplicationsDomain

// From checklistview.
var ChecklistSource = checklistview.Source

// From topology.
type TopologyLive = topology.Live
type TopologyRoute = topology.Route
