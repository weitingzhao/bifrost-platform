// Package assembly is the coordination domain's entry for the server.
//
// The parts of this domain the server binds, named here so the server reaches
// the domain only through this entry (TD-604). Each is the same value or type.
package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coordapi"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/windownotice"
	"github.com/weitingzhao/bifrost-platform/api/internal/evalreadings"
	"github.com/weitingzhao/bifrost-platform/api/internal/evalreadings/checkup"
	"github.com/weitingzhao/bifrost-platform/api/internal/saidstream"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadinbox"
)

// From coord.
var CoordEnsureSeats = coord.EnsureSeats
var CoordPostConclusion = coord.PostConclusion
var CoordPostConclusionCaused = coord.PostConclusionCaused
var CoordReaching = coord.Reaching
var CoordPostMessage = coord.PostMessage

type CoordProblemsRoute = coord.ProblemsRoute

var CoordOpenTasksExecutedBy = coord.OpenTasksExecutedBy
// CoordReadTasks reads the task letters of an actor for the ledger's line
// page, read-only (5-approvals/I59).
var CoordReadTasks = coord.ReadTasks
var CoordReadLetters = coord.ReadLetters
var CoordLettersAbout = coord.LettersAbout
var CoordReadRecipientMail = coord.ReadRecipientMail

// CoordReadAllMail reads every mailbox's counts at once, for the ledger's
// all-lines page.
var CoordReadAllMail = coord.ReadAllMail

type CoordRecipientMail = coord.RecipientMail

type CoordRoster = coord.Roster
type CoordRosterAt = coord.RosterAt
type CoordRosterRef = coord.RosterRef
type CoordLineMates = coord.LineMates
type CoordSuccessionReader = coord.SuccessionReader

type CoordActivity = coord.Activity

type CoordSuccessors = coord.Successors

var CoordMailSigns = coord.MailSigns
var CoordStartStallWatch = coord.StartStallWatch

type CoordSide = coord.Side
type CoordLineOpen = coord.LineOpen
type CoordSides = coord.Sides
type CoordSessionCommit = coord.SessionCommit
type CoordSessionCommits = coord.SessionCommits
type CoordLinesOpen = coord.LinesOpen

var CoordStartTeamWatch = coord.StartTeamWatch
var CoordActivityOf = coord.ActivityOf
var CoordLinesOpenOf = coord.LinesOpenOf

type CoordReportingLines = coord.ReportingLines

const CoordSeatMailType = coord.SeatMailType

var CoordSeatStatuses = coord.SeatStatuses
var CoordSendMessage = coord.SendMessage
var CoordStartAskWatch = coord.StartAskWatch
var CoordStartTaskWatch = coord.StartTaskWatch
var CoordWakes = coord.Wakes

// From coordapi.
type CoordAPIHost = coordapi.Host
type CoordAPIRoutes = coordapi.Routes

const CoordAPISeatStatusWindow = coordapi.SeatStatusWindow

// From windownotice.
var WindowNoticePost = windownotice.Post

// From evalreadings.
type EvalAgentCommit = evalreadings.AgentCommit
type EvalAgentCommits = evalreadings.AgentCommits
type EvalCommitFiles = evalreadings.CommitFiles
type EvalCommitMessage = evalreadings.CommitMessage

var EvalPagedMessages = evalreadings.PagedMessages
var EvalGiteaPages = evalreadings.GiteaPages
var EvalLandingChanges = evalreadings.LandingChanges

// EvalKeptMessages keeps the trailers of a commit read alone in the ledger,
// so each is read from Gitea once per environment.
var EvalKeptMessages = evalreadings.KeptMessages

var EvalHandler = evalreadings.Handler
var EvalLatest = evalreadings.Latest
var EvalNewCache = evalreadings.NewCache
var EvalMemoPathOwner = evalreadings.MemoPathOwner

// EvalLawScanPlacesHandler serves GET /readings/law-scan/places.
var EvalLawScanPlacesHandler = evalreadings.LawScanPlacesHandler

type EvalLookups = evalreadings.Lookups

// EvalTarget is a ledger standard bound to one of the readout's readings.
type EvalTarget = evalreadings.Target

// EvalReadD10 reads the D10 status beside ops-context.yaml for maturity_level.
var EvalReadD10 = evalreadings.ReadD10

type EvalLedgerWaitState = evalreadings.LedgerWaitState
type EvalLineVerify = evalreadings.LineVerify

// EvalLineBuffer and EvalBacklogItem are a line's buffers as the daily
// record keeps them (evalreadings.LineBuffer).
type EvalLineBuffer = evalreadings.LineBuffer
type EvalBacklogItem = evalreadings.BacklogItem

// EvalRunLedgerVerifyDaily keeps the ledger's verify counts once per Chicago
// day (evalreadings.RunLedgerVerifyDaily).
var EvalRunLedgerVerifyDaily = evalreadings.RunLedgerVerifyDaily

type EvalProm = evalreadings.Prom
type EvalSample = evalreadings.Sample

var EvalWorkforceEdges = evalreadings.WorkforceEdges

// From checkup.
type CheckupAPI = checkup.API
type CheckupExcluded = checkup.Excluded
type CheckupListing = checkup.Listing
type CheckupReport = checkup.Report

var CheckupTreeOf = checkup.TreeOf

type CheckupUniverseRepo = checkup.UniverseRepo

// From threadinbox.
type InboxConclusion = threadinbox.Conclusion

var InboxRecipient = threadinbox.Recipient

type InboxScan = threadinbox.Scan
type InboxSender = threadinbox.Sender

var InboxText = threadinbox.Text

// From saidstream.
type SaidStream = saidstream.Store

var NewSaidStream = saidstream.New

var SaidStreamWriteMetrics = saidstream.WriteMetrics
