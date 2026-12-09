package assembly

// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/fullci"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/rulesapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/runfacts"
	"github.com/weitingzhao/bifrost-platform/api/internal/ciconfig"
	"github.com/weitingzhao/bifrost-platform/api/internal/cidomains"
	"github.com/weitingzhao/bifrost-platform/api/internal/cirunview"
	"github.com/weitingzhao/bifrost-platform/api/internal/ciscore"
	"github.com/weitingzhao/bifrost-platform/api/internal/evidenceread"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasedrift"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitexec"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitwatch"
	"github.com/weitingzhao/bifrost-platform/api/internal/verification/ports"
)

// From fullci.
type FullCICheckRoute = fullci.CheckRoute
type FullCISources = fullci.CheckSources

var FullCIFirstParentsFrom = fullci.FirstParentsFrom

type FullCIFullCI = fullci.FullCI

// From rulesapi.
type RulesHost = rulesapi.Host
type RulesRoutes = rulesapi.Routes

// From runfacts.
var RunFactsPipelineRun = runfacts.PipelineRun

// From ciconfig.
type CIConfigAnswer = ciconfig.Answer
type CIConfigRoute = ciconfig.Route
type CIConfigPinAge = ciconfig.PinAge
type CIConfigPinAges = ciconfig.PinAges
type CIConfigPinReader = ciconfig.PinReader

// CIConfigPin is one pin of the configuration's answer (Answer.Pins).
type CIConfigPin = unitplan.PlanPin

// From cidomains.
type CIDomainsCache = cidomains.Cache

var CIDomainsChangedFilesFrom = cidomains.ChangedFilesFrom

type CIDomainsRoute = cidomains.Route
type CIDomainsSource = cidomains.Source

// From cirunview.
type CIRunViewAnswer = cirunview.Answer
type CIRunViewCache = cirunview.Cache
type CIRunViewFailedTask = cirunview.FailedTask

var CIRunViewFailure = cirunview.Failure

type CIRunViewFullCIRoute = cirunview.FullCIRoute
type CIRunViewPipelineObservation = cirunview.PipelineObservation

var CIRunViewPipelineRunObservation = cirunview.PipelineRunObservation
var CIRunViewPipelineRunStartedAt = cirunview.PipelineRunStartedAt
var CIRunViewPipelineTask = cirunview.PipelineTask
var CIRunViewReadRunStepsVia = cirunview.ReadRunStepsVia

const CIRunViewRunsDefault = cirunview.RunsDefault

type CIRunViewRunsRoute = cirunview.RunsRoute

var CIRunViewStartSummaries = cirunview.StartSummaries

type CIRunViewTaskRead = cirunview.TaskRead

var CIRunViewTaskRunState = cirunview.TaskRunState
var CIRunViewTaskTiming = cirunview.TaskTiming

type CIRunViewTimingsCache = cirunview.TimingsCache
type CIRunViewTimingsSource = cirunview.TimingsSource

var CIRunViewUnitTaskRuns = cirunview.UnitTaskRuns

// From ciscore.
type CIScoreCache = ciscore.Cache
type CIScoreDeclaration = ciscore.Declaration

var CIScoreLandingRepos = ciscore.LandingRepos
var CIScoreLastCleanup = ciscore.LastCleanup

type CIScoreRegistry = ciscore.Registry
type CIScoreRegistryRow = ciscore.RegistryRow

var CIScoreRepos = ciscore.Repos

type CIScoreRoute = ciscore.Route
type CIScoreSource = ciscore.Source

// From evidenceread.
var EvidenceCIBeside = evidenceread.CIBeside

type EvidenceCIRoute = evidenceread.CIRoute
type EvidenceCISources = evidenceread.CISources
type EvidenceCommitRoute = evidenceread.CommitRoute
type EvidenceCommitSources = evidenceread.CommitSources

var EvidenceFailedTasks = evidenceread.FailedTasks
var EvidenceLedgerCI = evidenceread.LedgerCI
var EvidenceLedgerCIStrict = evidenceread.LedgerCIStrict

type EvidencePlanRoute = evidenceread.PlanRoute
type EvidencePlanSources = evidenceread.PlanSources
type EvidenceScopeRoute = evidenceread.ScopeRoute
type EvidenceScopeSources = evidenceread.ScopeSources

var EvidenceUnitInstalls = evidenceread.UnitInstalls

// From unitexec.
type UnitExecCluster = unitexec.Cluster

var UnitExecCompareKey = unitexec.CompareKey

type UnitExecConfig = unitexec.Config
type UnitExecEvidenceRoute = unitexec.EvidenceRoute
type UnitExecEvidenceSources = unitexec.EvidenceSources
type UnitExecFuncCluster = unitexec.FuncCluster

var UnitExecGiteaTrees = unitexec.GiteaTrees

const UnitExecLabelPlan = unitexec.LabelPlan

var UnitExecPlacedConfig = unitexec.PlacedConfig
var UnitExecPlanOfSelector = unitexec.PlanOfSelector

type UnitExecRunsDeps = unitexec.RunsDeps

var UnitExecRunsSource = unitexec.RunsSource

type UnitExecTreesFunc = unitexec.TreesFunc

// From unitwatch.
type UnitWatchDailyDeps = unitwatch.DailyDeps

var UnitWatchDailySource = unitwatch.DailySource
var UnitWatchMainEvidenceSource = unitwatch.MainEvidenceSource
var UnitWatchOnMainMoved = unitwatch.OnMainMoved

type UnitWatchWatch = unitwatch.Watch

// From verification/ports: the rule versions, boundaries, landing history
// rules and catalog packages server passes across.
var PortsApproveRuleVersion = ports.ApproveRuleVersion

type PortsBoundaries = ports.Boundaries

var PortsCatalogPackages = ports.CatalogPackages
var PortsDeliveryBoundaries = ports.DeliveryBoundaries

type PortsHistoryCommit = ports.HistoryCommit

var PortsMainHistoryRules = ports.MainHistoryRules

type PortsRuleApproval = ports.RuleApproval

var PortsRuleApprovalChanges = ports.RuleApprovalChanges

type PortsRuleVersion = ports.RuleVersion

var PortsUnsigned = ports.Unsigned

// From releasedrift: the drift probe after each platform PROD release, which
// server runs in the workers with the release records, the ledger rollups
// and coordination's letter path lent.
type PostReleaseRecorder = releasedrift.Recorder
type PostReleaseRelease = releasedrift.Release
type PostReleaseLineDone = releasedrift.LineDone
