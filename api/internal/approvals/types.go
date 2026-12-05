package approvals

import (
	"encoding/json"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
)

const (
	StatusPending = "pending"
	// StatusApproved: decided, waiting for an executor. A transient refusal
	// (release window held, executor not reachable) also lands here and is
	// retried until execution.deadline; the Owner does not click again.
	StatusApproved = "approved"
	// StatusRunning: an executor holds a lease and has started.
	StatusRunning  = "running"
	StatusExecuted = "executed"
	StatusFailed   = "failed"
	StatusRejected = "rejected"
	StatusExpired  = "expired"
	// StatusUnknown: the lease lapsed past unknownGrace with no result. A
	// started run is never retried automatically; the first result posted
	// with the same lease is accepted once. The Owner can close it with
	// POST /approvals/{id}/resolve.
	StatusUnknown = "unknown"

	ttl = 24 * time.Hour
	// keepClosed is how many terminal approvals the state file retains.
	keepClosed = 500
	// keepTails is how many terminal approvals keep execution.output_tail.
	keepTails = 50
)

// Approval is one request stored under statefile key "approvals".
type Approval struct {
	ID string `json:"id"`
	// Number is the short global #n (execution card 4). 0 on records created
	// before numbering.
	Number     int            `json:"number,omitempty"`
	Action     string         `json:"action"`
	Tier       string         `json:"tier"`
	Params     map[string]any `json:"params"`
	ParamsHash string         `json:"params_hash"`
	// ApprovedLine is the canonical line the caller echoed when this request
	// was approved. Empty until then.
	ApprovedLine string `json:"approved_line,omitempty"`
	// ApprovalLine is filled by public() for readers. It is not stored.
	ApprovalLine string `json:"approval_line,omitempty"`
	// Track is filled by public(): "law" for a change of law (law_amend),
	// "daily" for every other card. A change of law is approved through its
	// own channel on Ops, apart from the daily cards (LAW-6).
	Track     string    `json:"track,omitempty"`
	Status    string    `json:"status"`
	Reason    string    `json:"reason"`
	Rollback  string    `json:"rollback,omitempty"`
	Requester string    `json:"requester"`
	CreatedAt time.Time `json:"created_at"`
	ExpiresAt time.Time `json:"expires_at"`
	DecidedAt time.Time `json:"decided_at,omitempty"`
	// DecidedBy is who made the decision: "owner" (an admin token on the
	// approve or reject route), the requester's session for a withdrawal,
	// "platform" for a superseded or expired card. Empty on records decided
	// before 2026-11-24 (Crew and the workshop count the Owner's steps here).
	DecidedBy string `json:"decided_by,omitempty"`
	Channel   string `json:"channel,omitempty"`
	// ConfirmedNumber is the number the approver repeated (confirm_number),
	// stored when it matched: what an executor reads back to know the
	// number was checked (landing grants, coordinator v3 §5.6 item 4).
	ConfirmedNumber int    `json:"confirmed_number,omitempty"`
	RejectReason    string `json:"reject_reason,omitempty"`
	Result          any    `json:"result,omitempty"`
	Error           string `json:"error,omitempty"`
	// Resolution is how the Owner closed an unknown result. Nil until then.
	Resolution *Resolution `json:"resolution,omitempty"`

	Env       string            `json:"env,omitempty"`
	Summary   string            `json:"summary,omitempty"`
	KeyParams map[string]string `json:"key_params,omitempty"`
	// Runner is who executes after approval: platform, host or owner.
	Runner          string `json:"runner,omitempty"`
	RequesterThread string `json:"requester_thread,omitempty"`
	WorkID          string `json:"work_id,omitempty"`
	// OwnerClass is the requester's claim that this card is one of the six
	// classes that stay the Owner's (SixClasses), or HW for a hardware,
	// network or architecture change (OwnerClassHardware); empty for a daily
	// card.
	// Only a change of law and the six classes should reach the Owner
	// (LAW-6); the readings count the rest as the gap.
	OwnerClass string `json:"owner_class,omitempty"`
	// Drill marks a request made to exercise the pages and the notices (v4
	// §20.3 rule 8, §20.5 scenario 9; W-31 2.5 gap 2, decision 2026-10-21): it
	// is never approved (approve answers 409), so it never runs; it says so
	// in its notice and is sent no reminder. It can be rejected to close it.
	Drill bool `json:"drill,omitempty"`
	// A Console admin is sending the exact GPU approval in the same interaction.
	// Only the first notice is delayed, and only while the card is pending.
	InlineGPUShutdown bool `json:"inline_gpu_shutdown,omitempty"`
	// Recipe and RecipeClass name the registered host recipe the platform
	// approved this card as (hostrecipes.go); empty on every other card.
	Recipe      string     `json:"recipe,omitempty"`
	RecipeClass string     `json:"recipe_class,omitempty"`
	Execution   *Execution `json:"execution,omitempty"`
	Deliveries  []Delivery `json:"deliveries,omitempty"`
	// extra is the JSON object keys this binary does not know. The store
	// writes them back. They are not part of the API.
	extra map[string]json.RawMessage
}

// Resolution is the Owner's close of an unknown result.
type Resolution struct {
	Outcome string    `json:"outcome"`
	Note    string    `json:"note"`
	At      time.Time `json:"at"`
	By      string    `json:"by"`
}

// Execution is everything after the decision. It is one block so it can move
// to the release queue or PG as a unit.
type Execution struct {
	// Deadline: an approval still waiting at this time expires.
	Deadline      time.Time `json:"deadline,omitempty"`
	Attempts      int       `json:"attempts"`
	LastRefusal   string    `json:"last_refusal,omitempty"`
	NextAttemptAt time.Time `json:"next_attempt_at,omitempty"`

	// TicketHost and TicketUntil: a host card (params.host) is claimed only
	// with a ticket, which the one-time code earned (ticket.go). The claim uses
	// the ticket up.
	// A pointer: stored records of every other card keep their bytes (the
	// stored format is pinned by a golden test), which a zero time would change.
	TicketHost  string     `json:"ticket_host,omitempty"`
	TicketUntil *time.Time `json:"ticket_until,omitempty"`

	ExecutorID     string    `json:"executor_id,omitempty"`
	LeaseID        string    `json:"lease_id,omitempty"`
	LeaseExpiresAt time.Time `json:"lease_expires_at,omitempty"`
	ClaimedAt      time.Time `json:"claimed_at,omitempty"`

	StartedAt    time.Time `json:"started_at,omitempty"`
	FinishedAt   time.Time `json:"finished_at,omitempty"`
	ExitCode     *int      `json:"exit_code,omitempty"`
	DurationMS   int64     `json:"duration_ms,omitempty"`
	OutputSHA256 string    `json:"output_sha256,omitempty"`
	// OutputTail is at most 2 KB, redacted on write (execution card 6).
	OutputTail string `json:"output_tail,omitempty"`
	Error      string `json:"error,omitempty"`
	LateResult bool   `json:"late_result,omitempty"`
	// extra is the JSON object keys this binary does not know. The store
	// writes them back. They are not part of the API.
	extra map[string]json.RawMessage
}

// Delivery is one notification attempt to one target (filled by S0-0b).
// Result is accepted (the push service took it), failed or skipped (no relay
// configured). Kind is which notice: created, failed, unknown, not_executed,
// reminder_waiting, reminder_expiring.
type Delivery struct {
	Kind    string    `json:"kind,omitempty"`
	Channel string    `json:"channel"`
	Target  string    `json:"target,omitempty"`
	At      time.Time `json:"at"`
	Result  string    `json:"result"`
	Error   string    `json:"error,omitempty"`
	// ClaimID and ClaimExpiresAt belong to a reminder claim. An expired claim
	// can be taken again. Finish and release match ClaimID.
	ClaimID        string    `json:"claim_id,omitempty"`
	ClaimExpiresAt time.Time `json:"claim_expires_at,omitempty"`
	// extra is the JSON object keys this binary does not know. The store
	// writes them back. They are not part of the API.
	extra map[string]json.RawMessage
}

// open is true while the record may still change without a new request.
func (a Approval) open() bool {
	switch a.Status {
	case StatusPending, StatusApproved, StatusRunning, StatusUnknown:
		return true
	}
	return false
}

// closedAt is the latest thing that happened. A resolution is that moment:
// the decision time is older, and prune would otherwise drop a long-unknown
// record in the same update that closed it.
func (a Approval) closedAt() time.Time {
	if a.Resolution != nil {
		return a.Resolution.At
	}
	if a.Execution != nil && !a.Execution.FinishedAt.IsZero() {
		return a.Execution.FinishedAt
	}
	if !a.DecidedAt.IsZero() {
		return a.DecidedAt
	}
	return a.CreatedAt
}

// public is the API view: the lease id is the executor's capability and is
// not shown to readers. approval_line is the canonical line for this record.
func (a Approval) public() Approval {
	if a.Execution != nil {
		e := *a.Execution
		e.LeaseID = ""
		a.Execution = &e
	}
	a.ApprovalLine = CanonicalApprovalLine(a)
	a.Track = TrackOf(a.Action)
	return a
}

// SixClasses are the classes that stay the Owner's whatever the rules. Hn
// is item n of CORE-1; its text is the law's, served by the laws' read
// (GET /api/v1/agentrt/laws?code=CORE-1), and is not repeated here.
var SixClasses = map[string]string{
	"H1": "CORE-1 1",
	"H2": "CORE-1 2",
	"H3": "CORE-1 3",
	"H4": "CORE-1 4",
	"H5": "CORE-1 5",
	"H6": "CORE-1 6",
}

// OwnerClassHardware is the requester's claim that a card is a hardware,
// network or architecture change, the third kind of card LAW-6 二 still
// sends to the Owner at this stage (LAW-15 一). Not one of the six classes.
const OwnerClassHardware = "HW"

// OwnerClassNoUndo is the requester's claim that a card is an action with no
// way back that belongs to no other kind (LAW-6 二, s15): it reaches the
// Owner only because a way back could not be added first. The readings count
// these apart, month by month; many of them say the register of ways back is
// behind.
const OwnerClassNoUndo = "NR"

// IsHardware says whether a card is a hardware, network or architecture
// change: claimed so, or an action that always is.
func IsHardware(a Approval) bool {
	if a.OwnerClass == OwnerClassHardware {
		return true
	}
	act, ok := actions.ByID(a.Action)
	return ok && act.Hardware
}

// The two tracks of cards.
const (
	TrackLaw   = "law"
	TrackDaily = "daily"
)

// lands: LAW-1.7 kind: do
//
// TrackOf names the track of an action's cards.
func TrackOf(action string) string {
	if action == "law_amend" || action == OwnerDecisionAction {
		return TrackLaw
	}
	return TrackDaily
}

// OwnerDecisionAction is the card that keeps one decision of the Owner as a
// record (actions.OwnerDecisionAction; ISSUE-105). It goes with the law
// tickets: it is the Owner's decision, not a daily card.
const OwnerDecisionAction = "owner_decision"

// namesItem says whether an executed owner_decision card lists item in its
// scope (params.items).
func namesItem(a Approval, item string) bool {
	if a.Action != OwnerDecisionAction || a.Status != StatusExecuted {
		return false
	}
	switch v := a.Params["items"].(type) {
	case []any:
		for _, x := range v {
			if s, _ := x.(string); s == item {
				return true
			}
		}
	case []string:
		for _, s := range v {
			if s == item {
				return true
			}
		}
	}
	return false
}

// What reached the Owner, one kind per card (LAW-6 二): ToOwner answers it.
const (
	ToOwnerDecision = "decision"
	ToOwnerLaw      = "law"
	ToOwnerSix      = "six"
	ToOwnerHardware = "hardware"
	ToOwnerNoUndo   = "no_undo"
	ToOwnerDaily    = "daily"
)

// ToOwner is the kind a card that reached the Owner counts as: a decision
// card, a law ticket, one of the six classes, a hardware change, a card with
// no way back, else daily (the gap LAW-6 二 closes to 0). It is "" for what
// did not reach him: a drill, his own Console shutdown, a card with no time.
func ToOwner(a Approval) string {
	switch {
	case a.Drill || a.InlineGPUShutdown || a.CreatedAt.IsZero() || a.Recipe != "":
		// A recipe card is approved by the platform and never reaches him.
		return ""
	case a.Action == OwnerDecisionAction:
		return ToOwnerDecision
	case TrackOf(a.Action) == TrackLaw:
		return ToOwnerLaw
	case SixClasses[a.OwnerClass] != "":
		return ToOwnerSix
	case IsHardware(a):
		return ToOwnerHardware
	case a.OwnerClass == OwnerClassNoUndo:
		return ToOwnerNoUndo
	}
	return ToOwnerDaily
}

// DailyCardNote is what the requesting thread reads back when it builds a
// card that is neither a law ticket nor one of the six classes. LAW-6 二:
// only those two reach the Owner's phone; everything else that can be undone
// runs by recipe or signed rule, with a record. The note tells the thread at
// the moment it decides, not afterwards in a reading.
const DailyCardNote = "daily card: it goes to the Owner's phone although it is neither a law ticket nor one of the six classes " +
	"(LAW-6 二, target 0 a day). If it is one of the six, withdraw it and create it again with owner_class H1-H6 (a client without that field puts owner_class in params). " +
	"If it can be undone within an hour, use a tier-B action or a recipe instead, and tell 5 Approvals which one is missing."

// lands: LAW-6.2 kind: prompt
//
// toOwnerNote is empty for law tickets, six-class cards, drills and the
// Owner's own inline shutdown; DailyCardNote otherwise.
func toOwnerNote(a Approval) string {
	if a.Drill || a.InlineGPUShutdown || a.Recipe != "" || a.OwnerClass != "" || IsHardware(a) || TrackOf(a.Action) == TrackLaw {
		return ""
	}
	return DailyCardNote
}
