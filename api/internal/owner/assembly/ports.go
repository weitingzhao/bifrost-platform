package assembly

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalnotify"
	lineledger "github.com/weitingzhao/bifrost-platform/api/internal/ledger"
	"github.com/weitingzhao/bifrost-platform/api/internal/owner/approvalhome"
)

// The lines' ledgers (api/internal/ledger), as the platform's assembly root
// wires them: the routes, what a read computes states from, and the readings
// the approvals domain lends a standard.
type (
	LedgerRoutes     = lineledger.Routes
	LedgerEvidence   = lineledger.Evidence
	LedgerCommit     = lineledger.Commit
	LedgerLiveness   = lineledger.Liveness
	LedgerReadingRef = lineledger.ReadingRef
	LedgerVerdict    = lineledger.Verdict
)

// LedgerApprovalsReading answers a standard's reading from the approval records.
var LedgerApprovalsReading = lineledger.ApprovalsReading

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
