package assembly

// What the server binds of the bus and of Alertmanager's entry (TD-604). Each
// is the same value or type.

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/acceptance"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/alertletters"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/cards"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/cataloglanding"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/catalogusers"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/dailynotice"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/drill"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/effect"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/gate"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/gatecluster"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/guardblock"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/guardhint"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/hook"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/hostdeploy"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/mailwake"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/observe"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/opsevents"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/ownernotice"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/ownerq"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/privilege"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/regressions"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/relay"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/runhooks"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/states"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/subscribe"
	"github.com/weitingzhao/bifrost-platform/api/internal/opsagent"
)

// From acceptance.
type BusAcceptanceAPI = acceptance.API

// From alertletters.
type BusAlertlettersConsumer = alertletters.Consumer

// From cards.
var BusCardsAnnounceInBackground = cards.AnnounceInBackground

type BusCardsCard = cards.Card

var BusCardsParseNotice = cards.ParseNotice

const BusCardsTypeCreated = cards.TypeCreated
const BusCardsTypeDecided = cards.TypeDecided
const BusCardsTypeExecuted = cards.TypeExecuted
const BusCardsTypeNotified = cards.TypeNotified

var BusCardsTypeOf = cards.TypeOf

// From cataloglanding.
type BusCataloglandingWriter = cataloglanding.Writer

// From catalogusers.
type BusCatalogusersWriter = catalogusers.Writer

// From dailynotice.
type BusDailynoticeSources = dailynotice.Sources

var BusDailynoticeStartOnProd = dailynotice.StartOnProd

// From drill: only the server may use these (drill_test.go).
var BusDrillRun = drill.Run
var BusDrillStream = drill.Stream

const BusDrillStreamPrefix = drill.StreamPrefix

// From effect.
type BusEffectDeps = effect.Deps

var BusEffectProblemEvidence = effect.ProblemEvidence
var BusEffectPromqlLabels = effect.PromqlLabels
var BusEffectRecordedRuns = effect.RecordedRuns

type BusEffectWakes = effect.Wakes

// From gate.
var BusGateFollowReceipts = gate.FollowReceipts

type BusGateGate = gate.Gate
type BusGateJSJourney = gate.JSJourney
type BusGateReceiptFeed = gate.ReceiptFeed

var BusGateWakeOn = gate.WakeOn

type BusGateWaker = gate.Waker

// From gatecluster.
type BusGateclusterFinishedRuns = gatecluster.FinishedRuns
type BusGateclusterGate = gatecluster.Gate
type BusGateclusterPGLedger = gatecluster.PGLedger

const BusGateclusterTypeRunFinished = gatecluster.TypeRunFinished
const BusGateclusterTypeWindowChanged = gatecluster.TypeWindowChanged

type BusGateclusterWatchSpec = gatecluster.WatchSpec

var BusGateclusterWriteMetrics = gatecluster.WriteMetrics

// From guardblock.
type BusGuardblockAPI = guardblock.API

// From guardhint.
type BusGuardhintAPI = guardhint.API

// From hook.
const BusHookEnvSecret = hook.EnvSecret

var BusHookMainOf = hook.MainOf

type BusHookMainReader = hook.MainReader

var BusHookNew = hook.New

type BusHookReconciler = hook.Reconciler

var BusHookReposFromEnv = hook.ReposFromEnv

const BusHookType = hook.Type

// From hostdeploy.
type BusHostdeployAPI = hostdeploy.API

var BusHostdeployPlanesFromEnv = hostdeploy.PlanesFromEnv

// From mailwake.
type BusMailwakeHub = mailwake.Hub

// From observe.
type BusObserveHandler = observe.Handler

var BusObserveNewCache = observe.NewCache

// From opsevents.
var BusOpseventsAutoRepair = opsevents.AutoRepair
var BusOpseventsJob = opsevents.Job
var BusOpseventsLoop = opsevents.Loop
var BusOpseventsMirror = opsevents.Mirror
var BusOpseventsPatrolFix = opsevents.PatrolFix
var BusOpseventsProbed = opsevents.Probed

type BusOpseventsSpeaker = opsevents.Speaker

// From ownernotice.
var BusOwnernoticeAnnounce = ownernotice.Announce
var BusOwnernoticeLiveness = ownernotice.Liveness

type BusOwnernoticeNotice = ownernotice.Notice

// From ownerq.
const BusOwnerqTypeAnswered = ownerq.TypeAnswered

// From privilege.
type BusPrivilegeAPI = privilege.API

// From regressions.
type BusRegressionsAPI = regressions.API
type BusRegressionsRegression = regressions.Regression

// From relay.
var BusRelayConfigFromEnv = relay.ConfigFromEnv
var BusRelayConnect = relay.Connect
var BusRelayConsumePasses = relay.ConsumePasses

type BusRelayCursor = relay.Cursor

var BusRelayCursorAt = relay.CursorAt
var BusRelayEnsureEventStreamUntil = relay.EnsureEventStreamUntil
var BusRelayEnvRE = relay.EnvRE
var BusRelayEventID = relay.EventID
var BusRelayEventStreamName = relay.EventStreamName
var BusRelayEventSubject = relay.EventSubject
var BusRelayEventsAfterOf = relay.EventsAfterOf

type BusRelayJSOut = relay.JSOut
type BusRelayLedger = relay.Ledger

var BusRelayListen = relay.Listen

type BusRelayPGLedger = relay.PGLedger

const BusRelayReaderUser = relay.ReaderUser

type BusRelayReceipts = relay.Receipts
type BusRelayRelay = relay.Relay

const BusRelayRelayUser = relay.RelayUser
const BusRelayTenant = relay.Tenant

type BusRelayTxBeginner = relay.TxBeginner

var BusRelayWatchStreamSizes = relay.WatchStreamSizes
var BusRelayWriteMetrics = relay.WriteMetrics

// From runhooks.
type BusRunhooksRegistry = runhooks.Registry

// From states.
type BusStatesDeps = states.Deps

var BusStatesWindow = states.Window

// From subscribe.
type BusSubscribeDetail = subscribe.Detail
type BusSubscribeDispatcher = subscribe.Dispatcher
type BusSubscribeEvent = subscribe.Event

var BusSubscribeRemembered = subscribe.Remembered
var BusSubscribeRosterClients = subscribe.RosterClients
var BusSubscribeRunDetail = subscribe.RunDetail

// From opsagent.
type OpsAgentAlertFact = opsagent.AlertFact
type OpsAgentHandler = opsagent.Handler

var OpsAgentNewHandler = opsagent.NewHandler
