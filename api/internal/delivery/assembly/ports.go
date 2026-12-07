package assembly

// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deploysource"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/migraterun"
	"github.com/weitingzhao/bifrost-platform/api/internal/cicddrift"
	"github.com/weitingzhao/bifrost-platform/api/internal/headrelease"
	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

// From deliveryapi.
var APIBindLandingTable = deliveryapi.BindLandingTable

type APIHost = deliveryapi.Host

var APILandingReposFromCluster = deliveryapi.LandingReposFromCluster

type APIReadyCache = deliveryapi.ReadyCache
type APIReadyQueueRoute = deliveryapi.ReadyQueueRoute
type APIRoutes = deliveryapi.Routes

// From deliveryreadings.
var ReadingsReadCommitsRuns = deliveryreadings.ReadCommitsRuns

// From deliveryview.
type ViewBoundaryRule = deliveryview.BoundaryRule
type ViewBoundarySource = deliveryview.BoundarySource
type ViewBoundaryVersion = deliveryview.BoundaryVersion

var ViewCachedGet = deliveryview.CachedGet

type ViewCommitReach = deliveryview.CommitReach

var ViewCommitsNotIn = deliveryview.CommitsNotIn

type ViewDeliveryProduction = deliveryview.DeliveryProduction

var ViewDiskFloorFromEnv = deliveryview.DiskFloorFromEnv

type ViewLandingRepo = deliveryview.LandingRepo
type ViewLiveRun = deliveryview.LiveRun

var ViewProjectBoundaryRule = deliveryview.ProjectBoundaryRule

type ViewRun = deliveryview.Run
type ViewTuningKey = deliveryview.TuningKey

// From deploysource.
var DeployDeployed = deploysource.Deployed

type DeployDeployments = deploysource.Deployments

var DeployProductionEvidence = deploysource.ProductionEvidence

const DeployRepo = deploysource.Repo

// From migraterun.
const MigrateActionID = migraterun.ActionID

type MigrateBeforeProd = migraterun.BeforeProd

const MigrateDefaultPoll = migraterun.DefaultPoll
const MigrateDefaultWait = migraterun.DefaultWait

type MigrateErrors = migraterun.Errors
type MigrateOwnSource = migraterun.OwnSource

var MigratePodLog = migraterun.PodLog

type MigrateRoute = migraterun.Route
type MigrateRunner = migraterun.Runner

// From cicddrift.
type DriftDeps = cicddrift.Deps
type DriftRoute = cicddrift.Route

var DriftStart = cicddrift.Start

// From headrelease.
var HeadCommitReach = headrelease.CommitReach
var HeadEnabled = headrelease.Enabled

type HeadHands = headrelease.Hands
type HeadLive = headrelease.Live
type HeadLiveDeps = headrelease.LiveDeps

var HeadNewLive = headrelease.NewLive

type HeadProdJudgementsRoute = headrelease.ProdJudgementsRoute
type HeadProdReads = headrelease.ProdReads
type HeadRecorded = headrelease.Recorded

var HeadRecordsOf = headrelease.RecordsOf

type HeadRunning = headrelease.Running

var HeadRunningNow = headrelease.RunningNow

type HeadReleasedRoute = headrelease.ReleasedRoute
type HeadShippableRoute = headrelease.ShippableRoute

var HeadSource = headrelease.Source

type HeadUnreleasedRoute = headrelease.UnreleasedRoute

// HeadShared lets the unreleased reads of a page share the release records.
type HeadShared = headrelease.Shared
type HeadWaker = headrelease.Waker

// From releases.
type ReleasesHandler = releases.Handler

var ReleasesNewHandler = releases.NewHandler
var ReleasesNewService = releases.NewService

// ReleasesReadDeployments reads the successful deploying runs of a lane and
// env from agentrt.release_record (verification's post-release drift probe
// reads platform PROD's).
var ReleasesReadDeployments = releases.ReadDeployments
var ReleasesRecorderWanted = releases.RecorderWanted

type ReleasesService = releases.Service
