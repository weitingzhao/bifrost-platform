// Package assembly is the compute domain's entry for the server.
//
// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.
package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/clusterops"
	"github.com/weitingzhao/bifrost-platform/api/internal/computenodes"
	"github.com/weitingzhao/bifrost-platform/api/internal/computereadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/devsession"
	"github.com/weitingzhao/bifrost-platform/api/internal/elasticreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/mcp"
	"github.com/weitingzhao/bifrost-platform/api/internal/operatorplane"
	"github.com/weitingzhao/bifrost-platform/api/internal/patrol"
	"github.com/weitingzhao/bifrost-platform/api/internal/placement"
	"github.com/weitingzhao/bifrost-platform/api/internal/selfhealth"
)

// From clusterops.
var ClusterOpsNew = clusterops.New
var ClusterOpsStartFailedBackupSweep = clusterops.StartFailedBackupSweep

// From computenodes.
var NodesNew = computenodes.New
var NodesPowerOffTarget = computenodes.PowerOffTarget
var NodesStartDeadNodeReclaim = computenodes.StartDeadNodeReclaim
var NodesBindLandDeliverRuns = computenodes.BindLandDeliverRuns

// From computereadings.
const ReadingsGroup = computereadings.Group

var ReadingsQueries = computereadings.Queries

// From devsession.
type DevSessionHandler = devsession.Handler

var DevSessionNewHandler = devsession.NewHandler
var DevSessionNewService = devsession.NewService

// From elasticreadings.
var ElasticGPUDomain = elasticreadings.GPUDomain
var ElasticWorkersDomain = elasticreadings.WorkersDomain

// From mcp.
type MCPHandler = mcp.Handler

var MCPNewHandler = mcp.NewHandler
var MCPToolNames = mcp.ToolNames

// From operatorplane.
type OperatorDeps = operatorplane.Deps

var OperatorMountPatrol = operatorplane.MountPatrol
var OperatorNew = operatorplane.New
var OperatorNewProxyMount = operatorplane.NewProxyMount

type OperatorPlane = operatorplane.Plane

// From patrol.
type PatrolHandler = patrol.Handler

var PatrolNewHandler = patrol.NewHandler
var PatrolOnFix = patrol.OnFix

// From placement.
var PlacementCIPreflightReason = placement.CIPreflightReason
var PlacementClusterPools = placement.ClusterPools
var PlacementEtcdNode = placement.EtcdNode

const PlacementHostIDLabel = placement.HostIDLabel

type PlacementLabelRule = placement.LabelRule
type PlacementNodeInput = placement.NodeInput
type PlacementNodeMetrics = placement.NodeMetrics
type PlacementNodeMetricsReader = placement.NodeMetricsReader
type PlacementPlacer = placement.Placer

var PlacementPostgresPrimary = placement.PostgresPrimary

type PlacementPromNodeMetrics = placement.PromNodeMetrics
type PlacementTaskProfile = placement.TaskProfile

// From selfhealth.
type SelfHealthArgoApp = selfhealth.ArgoApp
type SelfHealthArgoApps = selfhealth.ArgoApps
type SelfHealthHandler = selfhealth.Handler

var SelfHealthNewHandler = selfhealth.NewHandler
