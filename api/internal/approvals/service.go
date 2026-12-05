package approvals

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvalnotify"
	"github.com/weitingzhao/bifrost-platform/api/internal/hostrecipe"
	"github.com/weitingzhao/bifrost-platform/api/internal/owner/approvalhome"
)

// Service stores approvals, runs platform actions on approve, and hands the
// rest to an executor that claims them.
type Service struct {
	// Installed at startup; observers only copy execution materials, never authorize.
	BeforeExecution func(context.Context, Approval) context.Context
	AfterExecution  func(context.Context, any, error)
	// FollowUp, installed at startup, waits for what an action started to end
	// and returns the outcome the card should show (origin: #607, whose apply
	// run failed while the card said "executed"). It is called after the
	// action returned without error, while the lease is still renewed, with a
	// context that ends at the card's deadline. nil: the card records the
	// action's own answer, as before.
	FollowUp func(context.Context, Approval, any) (any, error)
	// Announce, installed at startup, hands every audited transition to the
	// bus (approval.card.*): a seat waiting on its card is woken by the
	// decision. Called after the state is stored and the audit written; it
	// must not block (2026-11-16).
	Announce func(transitions []Transition)
	// Assessment reads an existing stream for HTTP views only; installed at startup.
	// List reads are concurrent and must honor the shared context deadline.
	Assessment func(context.Context, string) map[string]any
	// OwnerAsleep says whether the Owner has gone to sleep and since when.
	// Installed at startup; nil, or a store that cannot be read, is awake.
	OwnerAsleep func(context.Context) (bool, time.Time)
	mu          sync.Mutex
	lists       listShare  // list_cache.go
	ticketKey   []byte     // see ticket.go; empty: no ticket is accepted
	recipes     *recipeSet // see hostrecipes.go; nil: no recipe card
	store       *store
	audit       *actuation.AuditLog
	now         func() time.Time
	threadInbox InboxSender
	inboxRun    InboxRunner // thread_inbox.go: made from the bound ports on first use
	auto        AutoApprover
	check       CreateCheck
	// openKey names what at most one open request may be for (landing
	// grants: one operation); "" for no such limit. Checked in the store's
	// own update, so two concurrent requests cannot both be open.
	openKey OpenKey
	// powerOffTarget says which node an admin may shut down by an inline
	// confirmation (the one compute powers on and off on demand); nil: none.
	powerOffTarget func(name string) bool
	// runnerID names this platform-api process as the executor of platform runs.
	runnerID string
	// requireConfirm makes confirm_number mandatory for tier D approvals from
	// phone and console. Off until the Console sends it; a value that is sent
	// is always checked.
	requireConfirm bool
	// notices counts Owner notices still being sent in the background.
	notices sync.WaitGroup
	// held is a finish whose write failed, keyed by approval id. The action
	// already ran; only the write is retried.
	held map[string]heldFinish
	// heartbeatTick replaces heartbeatEvery for a synchronous run; zero means the
	// default. Tests shorten it to watch the lease move while an executor runs.
	heartbeatTick time.Duration
}

// AutoApprover returns the id of a signed release policy that already covers
// a tier C request, or "" when the request must wait for the Owner. The
// direct call is re-checked by the route guard, which runs and audits it.
type AutoApprover func(ctx context.Context, action string, tier actions.Tier, params map[string]any) string

// CreateCheck refuses a request before its approval row is written, with the
// reason, when what it signs cannot run (TD-420: a pipeline run's mistyped
// commit). nil lets it be made.
type CreateCheck func(ctx context.Context, action string, params map[string]any) error

// OpenKey names the subject of which at most one request may be open
// (pending, approved, running or unknown) at a time; "" for none.
type OpenKey func(action string, params map[string]any) string

// SetOpenKey installs the one-open-request rule (review 694 R-02).
func (s *Service) SetOpenKey(fn OpenKey) {
	s.mu.Lock()
	s.openKey = fn
	s.mu.Unlock()
}

// SetPowerOffTarget installs which node a poweroff_compute_node card may be
// confirmed inline for.
func (s *Service) SetPowerOffTarget(fn func(name string) bool) {
	s.mu.Lock()
	s.powerOffTarget = fn
	s.mu.Unlock()
}

// inlinePowerOff is whether name is the node an inline confirmation may shut down.
func (s *Service) inlinePowerOff(name any) bool {
	n, ok := name.(string)
	s.mu.Lock()
	fn := s.powerOffTarget
	s.mu.Unlock()
	return ok && fn != nil && fn(n)
}

// errOpenRequest: another request for the same subject is open.
var errOpenRequest = errors.New("open request")

// SetCreateCheck installs the check every request goes through before its
// approval row is written.
func (s *Service) SetCreateCheck(fn CreateCheck) {
	s.mu.Lock()
	s.check = fn
	s.mu.Unlock()
}

// SetAutoApprover installs the release policy check. Tier D never consults it.
func (s *Service) SetAutoApprover(fn AutoApprover) {
	s.mu.Lock()
	s.auto = fn
	s.mu.Unlock()
}

// Pending returns the approvals still waiting for a decision.
func (s *Service) Pending() []Approval {
	out, _, _ := s.list(StatusPending)
	return out
}

// New loads the statefile at path (key "approvals" when path is $PLATFORM_DATA_DIR/approvals).
func New(path string, audit *actuation.AuditLog) *Service {
	host, _ := os.Hostname()
	if host == "" {
		host = "local"
	}
	return &Service{
		store:          newStore(path),
		audit:          audit,
		now:            func() time.Time { return time.Now().UTC() },
		runnerID:       "platform:" + host,
		requireConfirm: truthy(os.Getenv("APPROVAL_CONFIRM_NUMBER_REQUIRED")),
	}
}

// SetClock replaces the clock. Tests use it to expire approvals.
func (s *Service) SetClock(now func() time.Time) {
	if now == nil {
		return
	}
	s.mu.Lock()
	s.now = now
	s.mu.Unlock()
}

func (s *Service) clock() time.Time {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.now()
}

type createResult struct {
	Approval Approval
	Status   int
	Body     map[string]any
}

// createInput is POST /approvals. Thread and work id are labels; they are not
// params and are not in params_hash.
type createInput struct {
	Requester string
	Action    string
	Reason    string
	Rollback  string
	Params    map[string]any
	Thread    string
	WorkID    string
	// OwnerClass names which of the six classes that stay the Owner's this
	// request is (Approval.OwnerClass); empty for any other request.
	OwnerClass string
	// Drill: a request that is never approved (Approval.Drill).
	Drill             bool
	InlineGPUShutdown bool
}

var workIDPattern = regexp.MustCompile(`^(W-[0-9]+|TD-[0-9]+|LANE-[A-Za-z0-9-]+)$`)

func (s *Service) create(ctx context.Context, requester, action, reason, rollback string, params map[string]any) createResult {
	return s.createWith(ctx, createInput{Requester: requester, Action: action, Reason: reason, Rollback: rollback, Params: params})
}

// wall: approvals.create.home law: LAW-6 九 guards: a card that must be approved by a person created anywhere but the PROD platform revoke: never reviewed: 2026-12-02
func (s *Service) createWith(ctx context.Context, in createInput) createResult {
	action := strings.TrimSpace(in.Action)
	reason := strings.TrimSpace(in.Reason)
	rollback := strings.TrimSpace(in.Rollback)
	requester := strings.TrimSpace(in.Requester)
	thread := strings.TrimSpace(in.Thread)
	work := strings.TrimSpace(in.WorkID)
	ownerClass := strings.TrimSpace(in.OwnerClass)
	// A client whose request schema lacks owner_class can send it inside
	// params; it is taken out so it is not signed as an action parameter.
	params := in.Params
	if v, ok := params["owner_class"].(string); ok {
		params = maps.Clone(params)
		delete(params, "owner_class")
		if ownerClass == "" {
			ownerClass = strings.TrimSpace(v)
		}
	}
	if action == "" {
		return fail(400, "action is required")
	}
	if reason == "" {
		return fail(400, "reason is required")
	}
	if strings.ContainsAny(thread, "\r\n") || len(thread) > 120 {
		return fail(400, "requester_thread must be one line of at most 120 bytes")
	}
	if work != "" && (len(work) > 40 || !workIDPattern.MatchString(work)) {
		return fail(400, "work_id must look like W-n, TD-n or LANE-name")
	}
	if ownerClass != "" && ownerClass != OwnerClassHardware && ownerClass != OwnerClassNoUndo && SixClasses[ownerClass] == "" {
		return fail(400, "owner_class must be one of H1-H6 (the six classes that stay the Owner's), HW (a hardware, network or architecture change, LAW-6 二 3) or NR (no way back could be added, LAW-6 二)")
	}
	act, ok := actions.ByID(action)
	if !ok {
		return fail(404, "unknown action")
	}
	norm, err := act.Normalize(params)
	if err != nil {
		return fail(400, err.Error())
	}
	if err = actions.NormalizeRunner(act.ID, norm); err != nil {
		return fail(400, err.Error())
	}
	if act.ID == "owner_run_command" {
		command, _ := norm["command"].(string)
		if repo, path, covered := actions.CoveredBy(command); covered {
			return fail(400, fmt.Sprintf("this command applies %s/%s, which plan_manifest then apply_manifest cover: request plan_manifest with repo, path and commit instead", repo, path))
		}
	}
	if missing := act.Missing(norm); missing != "" {
		return fail(400, "missing param: "+missing)
	}
	tier := act.TierOf(ctx, norm)
	var recipe *hostrecipe.Match
	switch tier {
	case actions.TierB:
		// The Owner's Shut down on Command confirms in place (a card he
		// approves inline); agents call the B action directly.
		if in.InlineGPUShutdown {
			break
		}
		return failFields(400, map[string]any{
			"error":  "call directly",
			"action": act.ID,
			"tier":   string(actions.TierB),
		})
	case actions.TierX:
		return failFields(403, map[string]any{
			"error":  "forbidden",
			"action": act.ID,
			"tier":   string(actions.TierX),
		})
	case actions.TierC:
		s.mu.Lock()
		auto := s.auto
		s.mu.Unlock()
		// A drill is never approved, by a policy either: it is made to be seen waiting.
		if auto != nil && !in.Drill {
			if policyID := auto(ctx, act.ID, tier, norm); policyID != "" {
				return failFields(400, map[string]any{
					"error":            "call directly",
					"action":           act.ID,
					"tier":             string(actions.TierC),
					"auto_approved_by": policyID,
				})
			}
		}
	case actions.TierD:
		// After the tier check, so a tier X refusal (D10 paths) is still the
		// answer it was. A drill is shown, never approved, so it carries no
		// Owner decision to protect.
		if act.ID == "owner_run_command" && !in.Drill {
			command, _ := norm["command"].(string)
			if act.RunnerOf(norm) == actions.RunnerOwner {
				if m, ok := s.recipeOf(command); ok {
					recipe = &m
				}
			}
			// The two lines and the traps are for the Owner reading a card;
			// a recipe card is pinned byte for byte and never reaches him.
			if problem := ownerRunProblem(command, reason); problem != "" && recipe == nil {
				return fail(400, problem)
			}
		}
	default:
		return fail(400, "action cannot be requested")
	}
	// B and signed-policy flows above need no new human decision. All stored
	// requests (including drills) belong to the PROD approval home.
	if !approvalhome.IsProd() {
		return fail(http.StatusForbidden, approvalhome.Required)
	}
	s.mu.Lock()
	check := s.check
	s.mu.Unlock()
	if check != nil {
		if cerr := check(ctx, act.ID, norm); cerr != nil {
			return failFields(422, map[string]any{
				"error":  "refused at creation: " + cerr.Error(),
				"action": act.ID,
			})
		}
	}
	// A recipe card reaches nobody's phone, so it is made while he sleeps too.
	if asleep, since := s.ownerAsleep(ctx); asleep && !in.Drill && !in.InlineGPUShutdown && recipe == nil {
		return failFields(http.StatusConflict, map[string]any{
			"error": "the Owner has gone to sleep (since " + since.UTC().Format(time.RFC3339) + "); no card is created while he sleeps. " +
				"Keep this card ready and create it once he has said anything again; meanwhile do the work that needs no card",
			"action":       act.ID,
			"owner_asleep": since.UTC(),
		})
	}
	hash, err := actions.ParamsHash(norm)
	if err != nil {
		return fail(400, err.Error())
	}
	desc := act.Describe(ctx, norm, reason)
	now := s.clock()
	rec := Approval{
		ID:                newID(),
		Action:            act.ID,
		Tier:              string(tier),
		Params:            norm,
		ParamsHash:        hash,
		Status:            StatusPending,
		Reason:            reason,
		Rollback:          rollback,
		Requester:         requester,
		CreatedAt:         now,
		ExpiresAt:         now.Add(ttl),
		Env:               desc.Env,
		Summary:           desc.Summary,
		KeyParams:         desc.KeyParams,
		Runner:            act.RunnerOf(norm),
		RequesterThread:   thread,
		WorkID:            work,
		OwnerClass:        ownerClass,
		Drill:             in.Drill,
		InlineGPUShutdown: in.InlineGPUShutdown,
	}
	if recipe != nil {
		// Approved as it is made: the command is a registered recipe of a
		// class switched on (hostrecipes.go). Only the recipe token claims it.
		rec.Recipe, rec.RecipeClass = recipe.Recipe.Name, recipe.Recipe.Class
		rec.Status = StatusApproved
		rec.DecidedAt = now
		rec.DecidedBy = decidedByPlatform
		rec.Execution = &Execution{Deadline: now.Add(deadlineFor(rec.Runner))}
		rec.Result = actions.Handoff(rec.Action, rec.ID, rec.Params)
	}
	s.mu.Lock()
	openKey := s.openKey
	s.mu.Unlock()
	var open Approval
	var superseded []Approval
	err = s.store.update(func(doc *file) error {
		superseded = nil
		if openKey != nil && !in.Drill {
			if key := openKey(act.ID, norm); key != "" {
				var older []Approval
				for _, a := range doc.Approvals {
					if a.open() && !a.Drill && openKey(a.Action, a.Params) == key {
						// Its own requester may replace a card nobody has run
						// (origin #562: a card built wrong could not be
						// replaced, the Owner had to reject it). Anyone
						// else's card, or one already claimed, still blocks.
						if !supersedable(a, requester) {
							open = a
							return errOpenRequest
						}
						older = append(older, a)
					}
				}
				rec.Number = doc.nextNumber()
				for _, a := range older {
					a.Status = StatusRejected
					a.RejectReason = fmt.Sprintf("%s#%d", supersededPrefix, rec.Number)
					a.DecidedAt = now
					a.DecidedBy = decidedByPlatform
					doc.put(a)
					superseded = append(superseded, a)
				}
				doc.put(rec)
				return nil
			}
		}
		rec.Number = doc.nextNumber()
		doc.put(rec)
		return nil
	})
	if errors.Is(err, errOpenRequest) {
		return failFields(409, map[string]any{"error": "open_request: another request for the same subject is open", "action": act.ID,
			"open_id": open.ID, "open_number": open.Number, "open_status": open.Status})
	}
	if err != nil {
		return fail(500, "store approvals: "+err.Error())
	}
	if len(superseded) > 0 {
		evs := make([]event, 0, len(superseded))
		for _, a := range superseded {
			evs = append(evs, event{"approval.supersede", a.ID, StatusRejected, fmt.Sprintf("by #%d", rec.Number)})
		}
		s.record(nil, evs)
	}
	return createResult{Approval: rec, Status: 201}
}

// listFilter: "" and pending (default), open (pending, approved, running,
// unknown), all, or one exact status.
func listFilter(status string) (func(Approval) bool, bool) {
	switch status {
	case "", StatusPending:
		return func(a Approval) bool { return a.Status == StatusPending }, true
	case "open":
		return Approval.open, true
	case "all":
		return func(Approval) bool { return true }, true
	case StatusApproved, StatusRunning, StatusExecuted, StatusFailed, StatusRejected, StatusExpired, StatusUnknown:
		return func(a Approval) bool { return a.Status == status }, true
	}
	return nil, false
}

func (s *Service) list(status string) ([]Approval, int, map[string]any) {
	keep, ok := listFilter(status)
	if !ok {
		return nil, 400, map[string]any{"error": "status must be pending, open, all, or one status"}
	}
	doc, err := s.sweptDoc()
	if err != nil {
		return nil, 500, map[string]any{"error": "load approvals: " + err.Error()}
	}
	out := make([]Approval, 0)
	for _, a := range doc.Approvals {
		if keep(a) {
			out = append(out, a)
		}
	}
	sortNewest(out)
	return out, 200, nil
}

func (s *Service) get(ref string) (Approval, bool) {
	doc, err := s.sweptDoc()
	if err != nil {
		return Approval{}, false
	}
	return doc.find(strings.TrimSpace(ref))
}

// sweptDoc reads the document and, when a deadline has passed, writes the
// transitions first (pending → expired, approved → expired, running → unknown).
func (s *Service) sweptDoc() (file, error) {
	doc, err := s.store.read()
	if err != nil {
		return doc, err
	}
	now := s.clock()
	probe := doc
	probe.Approvals = append([]Approval(nil), doc.Approvals...)
	if len(sweep(&probe, now)) == 0 {
		return doc, nil
	}
	var evs []event
	var out file
	err = s.store.update(func(d *file) error {
		evs = sweep(d, now)
		out = *d
		if len(evs) == 0 {
			return errNoChange
		}
		return nil
	})
	if err != nil {
		return doc, err
	}
	s.record(nil, evs)
	if len(evs) == 0 {
		return s.store.read()
	}
	return out, nil
}

// sweep applies the time-based transitions in place and returns their audit lines.
func sweep(doc *file, now time.Time) []event {
	var evs []event
	for i := range doc.Approvals {
		a := &doc.Approvals[i]
		switch a.Status {
		case StatusPending:
			if now.After(a.ExpiresAt) {
				a.Status = StatusExpired
				a.DecidedAt = now
				a.DecidedBy = decidedByPlatform
				evs = append(evs, event{"approval.expire", a.ID, StatusExpired, "ttl 24h"})
			}
		case StatusApproved:
			if e := a.Execution; e != nil && !e.Deadline.IsZero() && now.After(e.Deadline) {
				a.Status = StatusExpired
				a.Error = "not executed before the execution deadline"
				if e.LastRefusal != "" {
					a.Error += "; last refusal: " + e.LastRefusal
				}
				evs = append(evs, event{"approval.expire", a.ID, StatusExpired, "execution deadline " + e.Deadline.Format(time.RFC3339)})
			}
		case StatusRunning:
			if e := a.Execution; e != nil && !e.LeaseExpiresAt.IsZero() && now.After(e.LeaseExpiresAt.Add(unknownGrace)) {
				a.Status = StatusUnknown
				a.Error = "executor lost: lease lapsed with no result"
				evs = append(evs, event{"approval.unknown", a.ID, StatusUnknown, "executor=" + e.ExecutorID})
			}
		}
	}
	return evs
}

type decided struct {
	Status int
	Body   map[string]any
	// events are audit lines for the handler to record with the caller.
	events []event
}

// approveInput is POST /approvals/{id}/approve.
type approveInput struct {
	Channel string
	// Confirm is confirm_number as sent; nil when absent.
	Confirm *int
	// ApprovalLine and ParamsHash are the caller's echo of the canonical line
	// and the stored params hash. Both are required and compared strictly.
	ApprovalLine string
	ParamsHash   string
	// By is who approves (Approval.DecidedBy).
	By string
}

func (s *Service) approve(ctx context.Context, id, channel string) decided {
	in := approveInput{Channel: channel}
	if rec, ok := s.find(id); ok {
		in.ApprovalLine = CanonicalApprovalLine(rec)
		in.ParamsHash = rec.ParamsHash
	}
	return s.approveWith(ctx, id, in)
}

// not-a-wall: an expired, decided or changed card is not approved: record integrity
func (s *Service) approveWith(ctx context.Context, ref string, in approveInput) decided {
	channel := strings.TrimSpace(in.Channel)
	switch channel {
	case "chat", "phone", "console":
	default:
		return decided{Status: 400, Body: map[string]any{"error": "channel must be chat, phone, or console"}}
	}
	now := s.clock()
	var rec Approval
	var refusal *decided
	var evs []event
	err := s.store.update(func(doc *file) error {
		refusal = nil
		evs = sweep(doc, now)
		found, ok := doc.find(strings.TrimSpace(ref))
		if !ok {
			refusal = &decided{Status: 404, Body: map[string]any{"error": "not found"}}
			return keepSwept(evs)
		}
		if found.Status == StatusExpired {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "expired", "status": StatusExpired}}
			return keepSwept(evs)
		}
		// A drill has no approval to give (v4 §20.5 scenario 9): whoever asks, on any channel.
		if found.Drill {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "a drill cannot be approved", "drill": true, "status": found.Status}}
			return keepSwept(evs)
		}
		if found.Status != StatusPending {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "already decided", "status": found.Status}}
			return keepSwept(evs)
		}
		hash, err := actions.ParamsHash(found.Params)
		if err != nil || hash != found.ParamsHash {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "params hash mismatch"}}
			return keepSwept(evs)
		}
		if d := consoleOnly(found, channel); d != nil {
			refusal = d
			return keepSwept(evs)
		}
		line := CanonicalApprovalLine(found)
		if in.ApprovalLine != line || in.ParamsHash != found.ParamsHash {
			msg := "approval_line does not match"
			if in.ApprovalLine == line {
				msg = "params_hash does not match"
			} else if in.ParamsHash != found.ParamsHash {
				msg = "approval_line and params_hash do not match"
			}
			refusal = &decided{Status: http.StatusConflict, Body: map[string]any{
				"error":         msg,
				"approval_line": line,
				"params_hash":   found.ParamsHash,
			}}
			return keepSwept(evs)
		}
		if d := s.checkConfirm(found, channel, in.Confirm); d != nil {
			refusal = d
			return keepSwept(evs)
		}
		found.DecidedAt = now
		found.DecidedBy = in.By
		found.Channel = channel
		found.ApprovedLine = line
		found.ConfirmedNumber = 0
		if in.Confirm != nil && *in.Confirm == found.Number && found.Number != 0 {
			found.ConfirmedNumber = found.Number
		}
		found.Status = StatusApproved
		found.Result = nil
		found.Error = ""
		runner := found.Runner
		if runner == "" {
			runner = actions.RunnerPlatform
			found.Runner = runner
		}
		found.Execution = &Execution{Deadline: now.Add(deadlineFor(runner))}
		if runner == actions.RunnerPlatform {
			s.claimLocked(&found, s.runnerID, now)
		} else {
			found.Result = actions.Handoff(found.Action, found.ID, found.Params)
		}
		doc.put(found)
		rec = found
		return nil
	})
	if err != nil {
		return decided{Status: 500, Body: map[string]any{"error": "store approvals: " + err.Error()}}
	}
	s.record(nil, evs)
	if refusal != nil {
		return *refusal
	}
	if rec.Status == StatusRunning {
		// The decision and lease are stored: disconnecting the approving client
		// must not cancel precheck or execution. Keep request values, but use
		// the persisted execution deadline rather than the request's lifetime.
		execCtx, cancel := context.WithDeadline(context.WithoutCancel(ctx), rec.Execution.Deadline)
		defer cancel()
		var runEvs []event
		var runErr error
		rec, runEvs, runErr = s.runPlatform(execCtx, rec)
		if runErr != nil {
			// The action may have finished, but the status was not stored.
			// Do not report executed and do not emit events for that transition.
			return decided{Status: http.StatusInternalServerError, Body: map[string]any{
				"error":  runErr.Error(),
				"id":     rec.ID,
				"status": rec.Status,
			}}
		}
		// One consumer for the first platform execution, including unknown
		// after a create timeout. The handler does not re-send a single status.
		s.record(nil, runEvs)
	}
	return decided{Status: decisionCode(rec), Body: decisionBody(rec)}
}

// keepSwept writes sweep transitions found on the way to a refusal.
func keepSwept(evs []event) error {
	if len(evs) == 0 {
		return errNoChange
	}
	return nil
}

// consoleOnly refuses a chat approval of tier D (ADR §5, decision 2026-10-10):
// a token holder could otherwise skip the MCP client's own refusal.
// Every approve path goes through this check. The server trusts the channel
// value an admin-token caller sends: channel is a label, not proof that the
// request came from the Console. Rejection carries no channel and stays open
// on every route.
// wall: approvals.approve.tier_d_console law: LAW-6 二 guards: a tier D card approved from a chat by any holder of a token revoke: never reviewed: 2026-12-02 basis: six-class:CORE-1.5
func consoleOnly(rec Approval, channel string) *decided {
	if rec.Tier != string(actions.TierD) || channel != "chat" {
		return nil
	}
	ref := rec.ID
	if rec.Number != 0 {
		ref = fmt.Sprintf("#%d (%s)", rec.Number, rec.ID)
	}
	body := map[string]any{
		"error":       "tier D is approved on Console only: " + ref,
		"id":          rec.ID,
		"tier":        rec.Tier,
		"console_url": approvalnotify.ConsoleClickPrefix + rec.ID,
	}
	if rec.Number != 0 {
		body["number"] = rec.Number
	}
	return &decided{Status: http.StatusForbidden, Body: body}
}

// checkConfirm: tier D (phone or console; chat is refused above) must repeat
// the number.
// wall: approvals.approve.tier_d_number law: LAW-6 二 guards: a tier D card approved by a mistap: the number is repeated revoke: when tier D cards carry a way back (LAW-6 一) reviewed: 2026-12-02
func (s *Service) checkConfirm(rec Approval, channel string, confirm *int) *decided {
	if rec.Tier != string(actions.TierD) || channel == "chat" || rec.Number == 0 {
		return nil
	}
	if confirm == nil {
		// A landing grant is written only for an approval whose number was
		// confirmed (coordinator v3 §5.6 item 4): refuse here, before the
		// Owner's click turns into a failed execution.
		if s.requireConfirm || slices.Contains(confirmRequired, rec.Action) {
			return &decided{Status: 400, Body: map[string]any{"error": "confirm_number required", "number": rec.Number}}
		}
		return nil
	}
	if *confirm != rec.Number {
		return &decided{Status: 409, Body: map[string]any{"error": "confirm_number does not match", "number": rec.Number}}
	}
	return nil
}

// confirmRequired are actions whose approval always repeats its number.
var confirmRequired = []string{"agentrt_rule_approve"}

func decisionCode(rec Approval) int {
	if rec.Status == StatusApproved || rec.Status == StatusRunning {
		return http.StatusAccepted
	}
	return http.StatusOK
}

func decisionBody(rec Approval) map[string]any {
	body := map[string]any{"status": rec.Status, "id": rec.ID, "runner": rec.Runner}
	if rec.Number != 0 {
		body["number"] = rec.Number
	}
	switch rec.Status {
	case StatusExecuted:
		body["result"] = rec.Result
	case StatusApproved:
		if rec.Result != nil {
			body["result"] = rec.Result
		}
		if e := rec.Execution; e != nil {
			body["deadline"] = e.Deadline
			body["attempts"] = e.Attempts
			if e.LastRefusal != "" {
				body["last_refusal"] = e.LastRefusal
				body["next_attempt_at"] = e.NextAttemptAt
			}
		}
	default:
		body["error"] = rec.Error
	}
	return body
}

func (s *Service) reject(ref, reason string) decided { return s.rejectBy(ref, reason, "") }

// rejectBy rejects and records who did (Approval.DecidedBy).
// not-a-wall: an expired or decided card is not rejected again: record integrity
func (s *Service) rejectBy(ref, reason, by string) decided {
	reason = oneLine(Redact(strings.TrimSpace(reason)))
	if reason == "" {
		return decided{Status: 400, Body: map[string]any{"error": "reason is required"}}
	}
	now := s.clock()
	var rec Approval
	var refusal *decided
	var evs []event
	err := s.store.update(func(doc *file) error {
		refusal = nil
		evs = sweep(doc, now)
		found, ok := doc.find(strings.TrimSpace(ref))
		if !ok {
			refusal = &decided{Status: 404, Body: map[string]any{"error": "not found"}}
			return keepSwept(evs)
		}
		if found.Status == StatusExpired {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "expired", "status": StatusExpired}}
			return keepSwept(evs)
		}
		if found.Status != StatusPending {
			refusal = &decided{Status: 409, Body: map[string]any{"error": "already decided", "status": found.Status}}
			return keepSwept(evs)
		}
		found.Status = StatusRejected
		found.RejectReason = reason
		found.DecidedAt = now
		found.DecidedBy = by
		doc.put(found)
		rec = found
		return nil
	})
	if err != nil {
		return decided{Status: 500, Body: map[string]any{"error": "store approvals: " + err.Error()}}
	}
	s.record(nil, evs)
	if refusal != nil {
		return *refusal
	}
	return decided{Status: 200, Body: map[string]any{"id": rec.ID, "status": rec.Status}}
}

// RecordDeliveries appends notification results to an approval (S0-0b).
func (s *Service) RecordDeliveries(ref string, ds []Delivery) error {
	if len(ds) == 0 {
		return nil
	}
	return s.store.update(func(doc *file) error {
		found, ok := doc.find(strings.TrimSpace(ref))
		if !ok {
			return fmt.Errorf("approval %s not found", ref)
		}
		found.Deliveries = capDeliveries(append(found.Deliveries, ds...))
		doc.put(found)
		return nil
	})
}

// event is one audit line, written after the state change it describes is stored.
type event struct {
	action, target, status, detail string
}

// record audits evs and pushes the ones that need the Owner.
func (s *Service) record(r *http.Request, evs []event) {
	s.writeAudit(r, evs)
	s.noticeEvents(evs)
}

// Transition is one audited change of a card, for the bus.
type Transition struct {
	AuditAction, ID, Action, Status string
	Number                          int
	// Detail is set for approval.notify only: the audit detail naming the push
	// (kind=… channel=…), which the bus keeps (bus/cards).
	Detail string
}

func (s *Service) announce(evs []event) {
	if s.Announce == nil || len(evs) == 0 {
		return
	}
	out := make([]Transition, 0, len(evs))
	for _, e := range evs {
		rec, ok := s.find(e.target)
		if !ok {
			continue
		}
		t := Transition{AuditAction: e.action, ID: rec.ID, Action: rec.Action, Status: e.status, Number: rec.Number}
		if e.action == "approval.notify" {
			t.Detail = e.detail
		}
		out = append(out, t)
	}
	if len(out) > 0 {
		s.Announce(out)
	}
}

func (s *Service) writeAudit(r *http.Request, evs []event) {
	s.announce(evs)
	if s.audit == nil {
		return
	}
	for _, e := range evs {
		detail := Redact(e.detail)
		if r != nil {
			s.audit.Record(r, e.action, e.target, e.status, detail)
			continue
		}
		s.audit.RecordDirect("platform", actuation.RoleAdmin, e.action, e.target, e.status, detail)
	}
}

// parseNumber accepts "57" and "#57".
func parseNumber(ref string) (int, bool) {
	ref = strings.TrimPrefix(strings.TrimSpace(ref), "#")
	if ref == "" || len(ref) > 9 {
		return 0, false
	}
	n, err := strconv.Atoi(ref)
	if err != nil || n <= 0 || strconv.Itoa(n) != ref {
		return 0, false
	}
	return n, true
}

func sortNewest(list []Approval) {
	// newest created first; stable enough for the console
	for i := 1; i < len(list); i++ {
		j := i
		for j > 0 && list[j].CreatedAt.After(list[j-1].CreatedAt) {
			list[j], list[j-1] = list[j-1], list[j]
			j--
		}
	}
}

func newID() string {
	return "appr_" + randomHex(8)
}

func randomHex(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		return fmt.Sprintf("%d", time.Now().UnixNano())
	}
	return hex.EncodeToString(b)
}

func truthy(v string) bool {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "1", "true", "on", "yes":
		return true
	}
	return false
}

func fail(status int, msg string) createResult {
	return createResult{Status: status, Body: map[string]any{"error": msg}}
}

func failFields(status int, body map[string]any) createResult {
	return createResult{Status: status, Body: body}
}

// lands: LAW-6.5 kind: do
//
// ownerAsleep asks OwnerAsleep with a short deadline, so a slow store delays
// a card by at most a second and then lets it through as before.
func (s *Service) ownerAsleep(ctx context.Context) (bool, time.Time) {
	if s.OwnerAsleep == nil {
		return false, time.Time{}
	}
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	return s.OwnerAsleep(ctx)
}
