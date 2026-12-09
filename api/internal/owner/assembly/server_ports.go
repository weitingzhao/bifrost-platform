package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/actuationpolicy"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentgovernance"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/approvalfacts"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/assessmentreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/ownercard"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planloop"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planpace"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/questionbridge"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalrecords"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalrules"
	"github.com/weitingzhao/bifrost-platform/api/internal/assessmentview"
	"github.com/weitingzhao/bifrost-platform/api/internal/instruments"
	"github.com/weitingzhao/bifrost-platform/api/internal/workactions"
)

// What the platform's assembly root (api/internal/server) wires from the
// approvals domain's other packages. The server reaches them only through
// this entry, so the domain can move its insides without touching the
// server (TD-604; reading server_assembly_bypass).

// The actuation gate's policy (actuationpolicy).
type ActuationPolicy = actuationpolicy.Policy

// Agent governance and its trust-override store (agentgovernance).
type GovernanceHandler = agentgovernance.Handler

var (
	NewGovernanceHandler                     = agentgovernance.NewHandler
	GovernanceTrustOverrideStoreWithFallback = agentgovernance.NewYAMLTrustOverrideStoreWithFallback
)

// The Owner card the agent runtime asks with (agentrt/ownercard).
type OwnerCardAsk = ownercard.Ask

// Approval facts for the plan loop, by card number (agentrt/approvalfacts).
var (
	ApprovalFactsBackfill = approvalfacts.Backfill
	ApprovalFactsByNumber = approvalfacts.ByNumber
)

// The assessments of a card or a question (agentrt/assessmentreadings,
// assessmentview).
const (
	AssessApproval = assessmentreadings.AssessApproval
	AssessCard     = assessmentreadings.AssessCard
)

var (
	ReadAssessment     = assessmentreadings.ReadAssessment
	AssessmentViewRead = assessmentview.Read
)

// The plan's routes, loop and pace (agentrt/planapi, planloop, planpace).
type (
	PlanAPIHost         = planapi.Host
	PlanAPIRecorderLogs = planapi.RecorderLogs
	PlanAPIRoutes       = planapi.Routes
	PlanLoop            = planloop.Loop
	PlanLoopSources     = planloop.Sources
)

const (
	PlanObserveEvery = planloop.PlanObserveEvery
	PlanBriefZone    = planpace.BriefZone
)

// The questions' bridge to the runtime (agentrt/questionbridge).
type (
	QuestionAcker        = questionbridge.Acker
	QuestionAnsweredCard = questionbridge.AnsweredCard
	QuestionRuntime      = questionbridge.Runtime
)

var QuestionAnnouncer = questionbridge.Announcer

// The approval readings (approvalreadings).
type (
	ApprovalBlockFact     = approvalreadings.BlockFact
	ApprovalBlocksRoute   = approvalreadings.BlocksRoute
	ApprovalReadingsRoute = approvalreadings.Route
	ApprovalSeatWait      = approvalreadings.SeatWait
	ApprovalWaitsRoute    = approvalreadings.WaitsRoute
)

var (
	ApprovedReleaseWaiting  = approvalreadings.ApprovedReleaseWaiting
	ApprovalBlockFactOfBody = approvalreadings.FactOfBody
	OpenReleaseCards        = approvalreadings.OpenReleaseCards
)

// The cards and questions kept as rows beside their ConfigMaps
// (approvalrecords).
type ApprovalRecordsCompareRoute = approvalrecords.CompareRoute

var (
	ApprovalRecordsBind             = approvalrecords.Bind
	ApprovalRecordsApprovalStatuses = approvalrecords.ApprovalStatuses
	ApprovalRecordsQuestionStatuses = approvalrecords.QuestionStatuses
)

// The rule approvals (approvalrules).
type (
	RuleApproval       = approvalrules.RuleApproval
	RuleApproveRuntime = approvalrules.RuleApproveRuntime
	RuleChange         = approvalrules.RuleChange
)

const RuleApproveAction = approvalrules.RuleApproveAction

var (
	RuleCoveredRequestRuns = approvalrules.CoveredRequestRuns
	RuleGrantApproval      = approvalrules.GrantApproval
	RuleOpenKey            = approvalrules.OpenKey
)

// The Owner's instruments (instruments).
type (
	InstrumentsGiteaSource = instruments.GiteaSource
	InstrumentsRoute       = instruments.Route
	InstrumentsService     = instruments.Service
)

var NewInstruments = instruments.New

// The work actions' routes (workactions).
type (
	WorkActionsHandler = workactions.Handler
	WorkManagedBy      = workactions.ManagedBy
	WorkSummary        = workactions.Summary
)
