package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalnotify"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	lineledger "github.com/weitingzhao/bifrost-platform/api/internal/ledger"
	"github.com/weitingzhao/bifrost-platform/api/internal/owner/approvalhome"
)

// The lines' ledgers (api/internal/ledger), as the platform's assembly root
// wires them: the routes, what a read computes states from, and the readings
// the approvals domain lends a standard.
type (
	LedgerRoutes       = lineledger.Routes
	LedgerRowsCache    = lineledger.RowsCache
	PlanConclusion     = planstore.Conclusion
	LedgerEvidence     = lineledger.Evidence
	LedgerCommit       = lineledger.Commit
	LedgerLiveness     = lineledger.Liveness
	LedgerReadingRef   = lineledger.ReadingRef
	LedgerTaskLetter   = lineledger.TaskLetter
	LedgerVerdict      = lineledger.Verdict
	LedgerRequestState = lineledger.RequestState
	LedgerDebt         = lineledger.Debt
	LedgerDebtSource   = lineledger.DebtSource
	LedgerDebtAge      = lineledger.DebtAge
	LedgerRosterSeat   = lineledger.RosterSeat
)

// LedgerWritableLines is the lines an actor writes the ledger of: its roster
// rows' and those of the senders of the open tasks it carries out.
var LedgerWritableLines = lineledger.TaskWritableLines

// The ledger's PROD reach for engine commits and infra manifests Argo
// syncs, which no release record carries (ledger.GitopsReach).
type (
	LedgerGitopsReach   = lineledger.GitopsReach
	LedgerSyncedApp     = lineledger.SyncedApp
	LedgerProdRunning   = lineledger.ProdRunning
	LedgerManifestApply = lineledger.ManifestApply
)

var LedgerNewGitopsReach = lineledger.NewGitopsReach

// LedgerApprovalsReading answers a standard's reading from the approval records.
var LedgerApprovalsReading = lineledger.ApprovalsReading

// LedgerApprovalsReadingBefore answers an approvals reading's previous day,
// and LedgerDayEnds the ends of the last ended day and the one before
// (a scorecard row's at and previous, 5-approvals/I41).
var (
	LedgerApprovalsReadingBefore = lineledger.ApprovalsReadingBefore
	LedgerDayEnds                = lineledger.DayEnds
)

// LedgerRead is every ledger entry's newest version, by id.
var LedgerRead = lineledger.Read

// LedgerKindStandard is the kind of a scorecard's standard.
const LedgerKindStandard = lineledger.KindStandard

// LedgerReadingPoint is a reading's value over one day and when it ended.
type LedgerReadingPoint = lineledger.ReadingPoint

// LedgerReleaseStepOf is a commit's release step from the paths it changes.
var LedgerReleaseStepOf = lineledger.ReleaseStepOf

// LedgerManifestsToCompare and LedgerSameManifests settle a k8s commit that
// changed only comments: its manifests hold the same documents before and after.
const (
	LedgerStepRelease = lineledger.StepRelease
	LedgerStepNone    = lineledger.StepNone
)

var (
	LedgerManifestsToCompare = lineledger.ManifestsToCompare
	LedgerSameManifests      = lineledger.SameManifests
)

// Where a silent-thread push opens, and the title of a Look push whose
// composed title is empty (owner/approvalhome).
const (
	ConsoleNeedsYou = approvalhome.ConsoleNeedsYou
	LookFallback    = approvalhome.LookFallback
)

// The approval notices (approvalnotify): a push, its message, and the
// redaction applied to what a push or a trace shows.
type NoticeMessage = approvalnotify.Message

var (
	Notify       = approvalnotify.Notify
	NoticeRedact = approvalnotify.Redact
)

// The plan store (agentrt/planstore): the law plans, the audit's
// conclusions, the plan read's sources and the store's refusals.
const PlanAuditDomain = planstore.AuditDomain

type (
	PlanSources     = planstore.PlanSources
	PlanRecorderLog = planstore.RecorderLog
	// PlanConclusionCache keeps the audit's conclusions between reads.
	PlanConclusionCache = planstore.ConclusionCache
)

var (
	PlanLawStandardGrades  = planstore.LawStandardGrades
	PlanNewestConclusion   = planstore.NewestConclusion
	PlanNewestConclusionBy = planstore.NewestConclusionBy
	LedgerPageMemo         = lineledger.PageMemo
	PlanSetAuditors        = planstore.SetAuditors
	PlanSetReadings        = planstore.SetReadings
	PlanBindExternalWork   = planstore.BindPlanExternalWork
	ErrPlanAsk             = planstore.ErrAsk
	ErrPlanBusy            = planstore.ErrBusy
	ErrPlanNotOwner        = planstore.ErrNotOwner
)

// The approvals domain's actions catalog and approval service (api/internal/actions,
// api/internal/approvals), as the platform's assembly root wires them.
type (
	ActionsAction          = actions.Action
	ActionsD10Paths        = actions.D10Paths
	ActionsHostDeployCheck = actions.HostDeployCheck
	ActionsLawCard         = actions.LawCard
	ActionsRuleChange      = actions.RuleChange
	ActionsTier            = actions.Tier
)

const (
	ActionsDeployHostBinaryAction = actions.DeployHostBinaryAction
	ActionsLawAmendAction         = actions.LawAmendAction
	ActionsNotRecordedHeader      = actions.NotRecordedHeader
	ActionsOwnerDecisionAction    = actions.OwnerDecisionAction
	ActionsTierB                  = actions.TierB
)

var (
	ActionsByID                   = actions.ByID
	ActionsCatalog                = actions.Catalog
	ActionsCheckLawAmend          = actions.CheckLawAmend
	ActionsCheckOwnerDecision     = actions.CheckOwnerDecision
	ActionsHostDeployRegistry     = actions.HostDeployRegistry
	ActionsSetHostRunning         = actions.SetHostRunning
	ActionsClassifyCreate         = actions.ClassifyCreate
	ActionsCreateAttemptFrom      = actions.CreateAttemptFrom
	ActionsExecuteLawAmend        = actions.ExecuteLawAmend
	ActionsExecuteOwnerDecision   = actions.ExecuteOwnerDecision
	ActionsExecuteOwnerRunCommand = actions.ExecuteOwnerRunCommand
	ActionsIdentityAnnotations    = actions.IdentityAnnotations
	ActionsIsTransient            = actions.IsTransient
	ActionsIsUncertain            = actions.IsUncertain
	ActionsObjectExists           = actions.ObjectExists
	ActionsObjectName             = actions.ObjectName
	ActionsParamsHash             = actions.ParamsHash
	ActionsProdApp                = actions.ProdApp
	ActionsRegisterExecutor       = actions.RegisterExecutor
	ActionsSetLawCard             = actions.SetLawCard
	ActionsSetRuleChangeLookup    = actions.SetRuleChangeLookup
	ActionsTransient              = actions.Transient
	ActionsUncertain              = actions.Uncertain
)

type (
	ApprovalsApproval     = approvals.Approval
	ApprovalsAutoApprover = approvals.AutoApprover
	ApprovalsInboxItem    = approvals.InboxItem
	ApprovalsInboxPorts   = approvals.InboxPorts
	ApprovalsInboxRunner  = approvals.InboxRunner
	ApprovalsInboxSender  = approvals.InboxSender
	ApprovalsService      = approvals.Service
	ApprovalsTransition   = approvals.Transition
)

const (
	ApprovalsApplyFollowEvery = approvals.ApplyFollowEvery
	ApprovalsSessionHeader    = approvals.SessionHeader
	ApprovalsStatusExecuted   = approvals.StatusExecuted
	ApprovalsStatusRejected   = approvals.StatusRejected
)

var (
	ApprovalsFollowApplyRun = approvals.FollowApplyRun
	ApprovalsMount          = approvals.Mount
	ApprovalsNew            = approvals.New
	ApprovalsRedact         = approvals.Redact
	ApprovalsSetInboxPorts  = approvals.SetInboxPorts
)

// ActionsSetPowerOffTarget tells the action catalog which node is the
// on-demand compute node, so poweroff_compute_node of it is tier B.
var ActionsSetPowerOffTarget = actions.SetPowerOffTarget
