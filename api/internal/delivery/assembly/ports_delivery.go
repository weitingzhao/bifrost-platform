package assembly

// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/delivery"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// From delivery.
type DeliveryActionRuns = delivery.ActionRuns
type DeliveryApprovalSeen = delivery.ApprovalSeen

var DeliveryBindActionRuns = delivery.BindActionRuns
var DeliveryBindCIRunReadings = delivery.BindCIRunReadings
var DeliveryBindLandingRepos = delivery.BindLandingRepos
var DeliveryBindPlacementReadings = delivery.BindPlacementReadings
var DeliveryBindUnitTaskReadings = delivery.BindUnitTaskReadings

type DeliveryBuildPlacement = delivery.BuildPlacement
type DeliveryCIReader = delivery.CIReader
type DeliveryCIRunReadings = delivery.CIRunReadings

var DeliveryCacheRoutes = delivery.CacheRoutes

type DeliveryFailedTask = delivery.FailedTask
type DeliveryGiteaAccess = delivery.GiteaAccess
type DeliveryHandler = delivery.Handler
type DeliveryKnownRegression = delivery.KnownRegression

var DeliveryLabelCause = delivery.LabelCause

type DeliveryLandedRepo = delivery.LandedRepo
type DeliveryMainHeadReader = delivery.MainHeadReader
type DeliveryMirrorPolicy = delivery.MirrorPolicy

var DeliveryNewHandler = delivery.NewHandler
var DeliveryNodeDatabasePrimary = delivery.NodeDatabasePrimary
var DeliveryNodeEtcd = delivery.NodeEtcd

type DeliveryNodeInput = delivery.NodeInput
type DeliveryNodeMetrics = delivery.NodeMetrics
type DeliveryNodeMetricsReader = delivery.NodeMetricsReader
type DeliveryNodeRole = delivery.NodeRole
type DeliveryPipelineRunStepsResponse = delivery.PipelineRunStepsResponse
type DeliveryPipelineRunView = delivery.PipelineRunView
type DeliveryPlacementReadings = delivery.PlacementReadings

var DeliveryReadersCompareN = delivery.ReadersCompareN

type DeliveryReleaseContextSources = delivery.ReleaseContextSources

var DeliveryRouteLandingFull = delivery.RouteLandingFull
var DeliverySetThreadRecipient = delivery.SetThreadRecipient

type DeliveryTaskProfile = delivery.TaskProfile
type DeliveryTaskRead = delivery.TaskRead
type DeliveryTaskRunFacts = delivery.TaskRunFacts
type DeliveryTimingsReader = delivery.TimingsReader
type DeliveryTimingsSource = delivery.TimingsSource

var DeliveryUnitTask = delivery.UnitTask

type DeliveryUnitTaskReadings = delivery.UnitTaskReadings

var DeliveryWithCause = delivery.WithCause
var DeliveryWriteBusReaderMetrics = delivery.WriteBusReaderMetrics

// From releasepolicy.
type PolicyApplyObject = releasepolicy.ApplyObject
type PolicyApplyPlan = releasepolicy.ApplyPlan
type PolicyAudit = releasepolicy.Audit
type PolicyCheckAnswer = releasepolicy.CheckAnswer

var PolicyComparisonFileCap = releasepolicy.ComparisonFileCap

type PolicyDecision = releasepolicy.Decision
type PolicyDeps = releasepolicy.Deps
type PolicyEngine = releasepolicy.Engine
type PolicyFieldManager = releasepolicy.FieldManager

var PolicyNew = releasepolicy.New
var PolicyNewChecker = releasepolicy.NewChecker

type PolicyOwnMigrations = releasepolicy.OwnMigrations

var PolicyOwnerKeyFingerprint = releasepolicy.OwnerKeyFingerprint
var PolicyPathMatches = releasepolicy.PathMatches
var PolicyPolicyAnchors = releasepolicy.PolicyAnchors
var PolicyReleasePipeline = releasepolicy.ReleasePipeline
var PolicyRemindersWanted = releasepolicy.RemindersWanted
var PolicyRuleAnchors = releasepolicy.RuleAnchors

type PolicyShipment = releasepolicy.Shipment
type PolicyTier = releasepolicy.Tier

var PolicyUnfreezeCommand = releasepolicy.UnfreezeCommand
var PolicyVerifyAnchored = releasepolicy.VerifyAnchored
var PolicyWriteMetrics = releasepolicy.WriteMetrics
