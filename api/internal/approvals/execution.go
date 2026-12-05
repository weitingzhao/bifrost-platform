package approvals

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

const (
	// platformDeadline: a platform action still refused (transiently) this long
	// after approval expires.
	platformDeadline = time.Hour
	// handoffDeadline: owner and host actions must be claimed within a day,
	// the window owner-run.sh always allowed.
	handoffDeadline = 24 * time.Hour

	leaseFor       = 60 * time.Second
	heartbeatEvery = 20 * time.Second
	// unknownGrace: a running record whose lease lapsed this long ago is unknown.
	unknownGrace = 10 * time.Minute

	retryBase = 30 * time.Second
	retryMax  = 5 * time.Minute

	maxTail    = 2048
	maxErrText = 300
)

func deadlineFor(runner string) time.Duration {
	if runner == actions.RunnerPlatform {
		return platformDeadline
	}
	return handoffDeadline
}

func backoff(attempts int) time.Duration {
	d := retryBase
	for i := 1; i < attempts && d < retryMax; i++ {
		d *= 2
	}
	if d > retryMax {
		d = retryMax
	}
	return d
}

// claimLocked moves an approved record to running under a new lease. Callers
// run it inside store.update, so two claimers cannot both win.
func (s *Service) claimLocked(a *Approval, executor string, now time.Time) string {
	if a.Execution == nil {
		a.Execution = &Execution{Deadline: now.Add(deadlineFor(a.Runner))}
	}
	e := a.Execution
	lease := "lease_" + randomHex(12)
	e.Attempts++
	e.ExecutorID = executor
	e.LeaseID = lease
	e.LeaseExpiresAt = now.Add(leaseFor)
	e.ClaimedAt = now
	e.StartedAt = now
	e.NextAttemptAt = time.Time{}
	a.Status = StatusRunning
	return lease
}

// precheck refuses to start a record whose stored params no longer hash to
// params_hash, or that classifies as tier X now (D10). "" means go.
func precheck(ctx context.Context, a Approval) string {
	hash, err := actions.ParamsHash(a.Params)
	if err != nil || hash != a.ParamsHash {
		return "params hash mismatch at execution"
	}
	act, ok := actions.ByID(a.Action)
	if !ok {
		return "unknown action"
	}
	if act.TierOf(ctx, a.Params) == actions.TierX {
		return "action classifies as tier X at execution (D10); not run"
	}
	return ""
}

// runPlatform executes a record this process claimed and stores the outcome.
// The approve handler audits its own call; the retry loop records the events.
func (s *Service) runPlatform(ctx context.Context, rec Approval) (Approval, []event, error) {
	if s.BeforeExecution != nil {
		ctx = s.BeforeExecution(ctx, rec)
	}
	lease := rec.Execution.LeaseID
	started := s.clock()
	var result any
	var execErr error
	if msg := precheck(ctx, rec); msg != "" {
		execErr = fmt.Errorf("%s", msg)
	} else {
		stop := make(chan struct{})
		done := make(chan struct{})
		every := s.heartbeatInterval()
		safego.Go("approvals.lease", func() {
			defer close(done)
			t := time.NewTicker(every)
			defer t.Stop()
			for {
				select {
				case <-stop:
					return
				case <-t.C:
					if !s.backgroundRenew(rec.ID, lease) {
						return
					}
				}
			}
		})
		attempt := 1
		if rec.Execution != nil && rec.Execution.Attempts > 0 {
			attempt = rec.Execution.Attempts
		}
		runCtx := actions.WithParamsHash(actions.WithCreateAttempt(ctx, rec.ID, attempt), rec.ParamsHash)
		result, execErr = actions.Execute(runCtx, rec.Action, rec.Params)
		if execErr == nil && s.FollowUp != nil {
			fctx, cancel := runCtx, context.CancelFunc(func() {})
			if rec.Execution != nil && !rec.Execution.Deadline.IsZero() {
				fctx, cancel = context.WithDeadline(runCtx, rec.Execution.Deadline)
			}
			result, execErr = s.FollowUp(fctx, rec, result)
			cancel()
		}
		close(stop)
		<-done
	}
	if s.AfterExecution != nil {
		s.AfterExecution(ctx, result, execErr)
	}
	return s.finishPlatform(rec.ID, lease, started, result, execErr)
}

// heartbeatInterval is how often a synchronous run renews its lease. A run
// may now last until the record's deadline, far longer than the lease and the
// grace after it, so the record stays running only while this heartbeat does.
func (s *Service) heartbeatInterval() time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.heartbeatTick > 0 {
		return s.heartbeatTick
	}
	return heartbeatEvery
}

// heldFinish is a result whose final write did not land. The action is not
// run again; flushHeld retries this write while the same lease is still valid.
type heldFinish struct {
	lease   string
	started time.Time
	result  any
	execErr error
}

func (s *Service) rememberFinish(id, lease string, started time.Time, result any, execErr error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.held == nil {
		s.held = map[string]heldFinish{}
	}
	s.held[id] = heldFinish{lease: lease, started: started, result: result, execErr: execErr}
}

func (s *Service) forgetFinish(id, lease string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	h, ok := s.held[id]
	if !ok {
		return
	}
	if lease != "" && h.lease != lease {
		return
	}
	delete(s.held, id)
}

// flushHeld retries a finish whose write failed. It does not run the action.
// A read error leaves the held result in place so the next pass retries the
// write. The held result is dropped only when the record was read and is
// gone, the lease has changed, or the record is already finished or past
// unknownGrace. Past that grace the record becomes unknown by the lapse rule.
func (s *Service) flushHeld() {
	s.mu.Lock()
	if len(s.held) == 0 {
		s.mu.Unlock()
		return
	}
	pending := make(map[string]heldFinish, len(s.held))
	for id, h := range s.held {
		pending[id] = h
	}
	s.mu.Unlock()
	now := s.clock()
	for id, h := range pending {
		rec, ok, err := s.load(id)
		if err != nil {
			continue
		}
		if !ok || rec.Execution == nil || rec.Execution.LeaseID != h.lease || rec.Status != StatusRunning || lapseRunning(&rec, now) {
			s.forgetFinish(id, h.lease)
			continue
		}
		_, evs, err := s.finishPlatform(id, h.lease, h.started, h.result, h.execErr)
		if err != nil {
			continue
		}
		s.record(nil, evs)
	}
}

func (s *Service) finishPlatform(id, lease string, started time.Time, result any, execErr error) (Approval, []event, error) {
	now := s.clock()
	var out Approval
	var evs []event
	err := s.store.update(func(doc *file) error {
		evs = nil
		a, ok := doc.find(id)
		if !ok {
			return errNoChange
		}
		out = a
		e := a.Execution
		if e == nil || e.LeaseID != lease {
			return errNoChange
		}
		// Same clock and the same transition renew and result apply: once the
		// lease is past unknownGrace the record is unknown inside this write,
		// whether or not sweep has run. A transient refusal then cannot requeue.
		wasUnknown := a.Status == StatusUnknown
		lapsed := lapseRunning(&a, now)
		if lapsed {
			markLeaseUnknown(&a)
		}
		switch a.Status {
		case StatusRunning:
			if execErr != nil && actions.IsUncertain(execErr) {
				// The create response does not prove the object is absent.
				// Leave the record unknown; do not requeue under a new name.
				e.Error = oneLine(Redact(execErr.Error()))
				a.Status = StatusUnknown
				a.Error = e.Error
				e.LeaseExpiresAt = time.Time{}
				evs = append(evs, event{"approval.unknown", a.ID, StatusUnknown, a.Error})
				break
			}
			if execErr != nil && actions.IsTransient(execErr) {
				requeue(&a, oneLine(execErr.Error()), now)
				evs = append(evs, event{"approval.queue", a.ID, StatusApproved,
					fmt.Sprintf("attempt=%d refusal=%s", e.Attempts, e.LastRefusal)})
				break
			}
			finishWith(&a, started, now, result, execErr)
			evs = append(evs, event{"approval.execute", a.ID, a.Status, executeDetail(a)})
		case StatusUnknown:
			if e.LateResult {
				return errNoChange
			}
			if execErr != nil && actions.IsTransient(execErr) {
				if !lapsed {
					return errNoChange
				}
				if !wasUnknown {
					evs = append(evs, event{"approval.unknown", a.ID, StatusUnknown, a.Error})
				}
				doc.put(a)
				out = a
				return nil
			}
			if execErr != nil && actions.IsUncertain(execErr) {
				// Already unknown: keep the newer reason, do not notify again.
				e.Error = oneLine(Redact(execErr.Error()))
				a.Error = e.Error
				e.LeaseExpiresAt = time.Time{}
				if !wasUnknown {
					evs = append(evs, event{"approval.unknown", a.ID, StatusUnknown, a.Error})
				}
				doc.put(a)
				out = a
				return nil
			}
			if lapsed && !wasUnknown {
				evs = append(evs, event{"approval.unknown", a.ID, StatusUnknown, "executor=" + e.ExecutorID})
			}
			e.LateResult = true
			finishWith(&a, started, now, result, execErr)
			evs = append(evs, event{"approval.late_result", a.ID, a.Status, executeDetail(a)})
		default:
			return errNoChange
		}
		doc.put(a)
		out = a
		return nil
	})
	if err != nil {
		// The transition was not stored. Keep the result for this lease and
		// return no events, so a caller cannot announce a status that is not
		// on disk. The action is not run again.
		s.rememberFinish(id, lease, started, result, execErr)
		stored, ok := s.find(id)
		if !ok {
			stored = Approval{ID: id}
		}
		return stored, nil, fmt.Errorf("store approvals: %s", err.Error())
	}
	s.forgetFinish(id, lease)
	return out, evs, nil
}

func requeue(a *Approval, refusal string, now time.Time) {
	e := a.Execution
	e.LastRefusal = oneLine(Redact(refusal))
	e.NextAttemptAt = now.Add(backoff(e.Attempts))
	e.ExecutorID = ""
	e.LeaseID = ""
	e.LeaseExpiresAt = time.Time{}
	e.ClaimedAt = time.Time{}
	e.StartedAt = time.Time{}
	a.Status = StatusApproved
	a.Result = nil
	a.Error = ""
}

func finishWith(a *Approval, started, now time.Time, result any, execErr error) {
	e := a.Execution
	e.FinishedAt = now
	e.DurationMS = now.Sub(started).Milliseconds()
	e.LeaseExpiresAt = time.Time{}
	if execErr != nil {
		a.Status = StatusFailed
		a.Error = oneLine(Redact(execErr.Error()))
		a.Result = nil
		e.Error = a.Error
		return
	}
	a.Status = StatusExecuted
	a.Result = result
	a.Error = ""
}

func executeDetail(a Approval) string {
	if a.Status == StatusExecuted {
		return StatusExecuted
	}
	return a.Error
}

// lapseRunning reports that a running lease is past LeaseExpiresAt + unknownGrace.
// The check uses the caller's clock and does not depend on sweep having run.
func lapseRunning(a *Approval, now time.Time) bool {
	e := a.Execution
	return a.Status == StatusRunning && e != nil && !e.LeaseExpiresAt.IsZero() && now.After(e.LeaseExpiresAt.Add(unknownGrace))
}

func markLeaseUnknown(a *Approval) {
	a.Status = StatusUnknown
	a.Error = "executor lost: lease lapsed with no result"
}

// renew extends a lease that is still running under lease.
// A lease that has expired but is still inside unknownGrace may renew.
// Once now is past LeaseExpiresAt + unknownGrace the record becomes unknown
// in this write, whether or not sweep has run, and renew does not extend it.
// A store error is returned to the caller; it is not treated as success.
func (s *Service) renew(id, lease string) (Approval, bool, error) {
	now := s.clock()
	var out Approval
	var evs []event
	renewed := false
	err := s.store.update(func(doc *file) error {
		renewed = false
		evs = nil
		a, ok := doc.find(id)
		if !ok {
			return errNoChange
		}
		out = a
		if a.Execution == nil || a.Execution.LeaseID != lease {
			return errNoChange
		}
		if lapseRunning(&a, now) {
			markLeaseUnknown(&a)
			evs = []event{{"approval.unknown", a.ID, StatusUnknown, "executor=" + a.Execution.ExecutorID}}
			doc.put(a)
			out = a
			return nil
		}
		if a.Status != StatusRunning {
			return errNoChange
		}
		a.Execution.LeaseExpiresAt = now.Add(leaseFor)
		doc.put(a)
		out = a
		renewed = true
		return nil
	})
	if err != nil {
		return out, false, err
	}
	s.record(nil, evs)
	return out, renewed, nil
}

// backgroundRenew is the in-process heartbeat. A store error is recorded
// instead of being dropped. A lost lease is recorded by renew; this returns
// false so the heartbeat stops instead of treating that refusal as success.
func (s *Service) backgroundRenew(id, lease string) bool {
	out, renewed, err := s.renew(id, lease)
	if err != nil {
		s.record(nil, []event{{"approval.renew", id, "error", oneLine(Redact(err.Error()))}})
		return true
	}
	if !renewed && out.Status == StatusUnknown {
		return false
	}
	if !renewed {
		return false
	}
	return true
}

// RunRetries retries platform approvals left approved by a transient refusal,
// applies the time-based transitions and sends the pending reminders, every
// interval until ctx ends.
func (s *Service) RunRetries(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if ctx.Err() != nil {
				return
			}
			s.retryDue(ctx)
			s.RetryThreadInbox(ctx)
			s.notifyCreated(ctx, createdFallbackAfter)
			s.remindDue(ctx)
		}
	}
}

func (s *Service) retryDue(ctx context.Context) {
	// Retry a finish that was computed but not stored before sweep can turn
	// a lapsed lease into unknown. A read error keeps the held result.
	// A lapsed lease drops it.
	s.flushHeld()
	doc, err := s.sweptDoc()
	if err != nil {
		return
	}
	now := s.clock()
	for _, a := range doc.Approvals {
		// A stopped loop claims nothing more: an approval claimed now would run on a
		// cancelled context and be recorded failed without having run.
		if ctx.Err() != nil {
			return
		}
		if !retryable(a, now) {
			continue
		}
		rec, ok := s.claimInternal(a.ID)
		if !ok {
			continue
		}
		// The loop's context ends at shutdown; the action it already claimed does not.
		_, evs, err := s.runPlatform(context.WithoutCancel(ctx), rec)
		if err != nil {
			continue
		}
		s.record(nil, evs)
	}
}

func retryable(a Approval, now time.Time) bool {
	return a.Status == StatusApproved && a.Runner == actions.RunnerPlatform &&
		a.Execution != nil && !now.Before(a.Execution.NextAttemptAt)
}

func (s *Service) claimInternal(id string) (Approval, bool) {
	now := s.clock()
	var out Approval
	claimed := false
	err := s.store.update(func(doc *file) error {
		claimed = false
		a, ok := doc.find(id)
		if !ok || !retryable(a, now) {
			return errNoChange
		}
		if !a.Execution.Deadline.IsZero() && now.After(a.Execution.Deadline) {
			return errNoChange
		}
		s.claimLocked(&a, s.runnerID, now)
		doc.put(a)
		out = a
		claimed = true
		return nil
	})
	return out, err == nil && claimed
}

// claimInput is POST /approvals/claim.
type claimInput struct {
	// Host is set by the route from the caller's token name (host-<name>), never
	// from the body: a machine's executor claims only its own host cards.
	Host string `json:"-"`
	// RecipeOnly is set by the route for the recipe token (hostrecipes.go):
	// it claims owner cards the platform approved as recipes and nothing else.
	RecipeOnly bool     `json:"-"`
	ExecutorID string   `json:"executor_id"`
	ID         string   `json:"id"`
	Runners    []string `json:"runners"`
	Actions    []string `json:"actions"`
}

// claimRunners is what each role may claim: the executor token only host
// work; the Owner's admin token owner work, and host work as the fallback.
func claimRunners(role actuation.Role, asked []string) map[string]bool {
	allowed := map[string]bool{}
	switch role {
	case actuation.RoleExecutor:
		allowed[actions.RunnerHost] = true
	case actuation.RoleAdmin:
		allowed[actions.RunnerOwner] = true
		allowed[actions.RunnerHost] = true
	}
	if len(asked) == 0 {
		return allowed
	}
	out := map[string]bool{}
	for _, r := range asked {
		if allowed[strings.TrimSpace(r)] {
			out[strings.TrimSpace(r)] = true
		}
	}
	return out
}

// wall: approvals.claim.runner law: LAW-6 二 guards: an executor claiming cards of a runner its token was not issued for revoke: never reviewed: 2026-12-02
func (s *Service) claim(ctx context.Context, role actuation.Role, in claimInput) decided {
	executor := strings.TrimSpace(in.ExecutorID)
	if executor == "" || len(executor) > 80 || strings.ContainsAny(executor, "\r\n") {
		return decided{Status: 400, Body: map[string]any{"error": "executor_id is required (one line, at most 80 bytes)"}}
	}
	runners := claimRunners(role, in.Runners)
	if in.RecipeOnly {
		runners = map[string]bool{actions.RunnerOwner: true}
	}
	if len(runners) == 0 {
		return decided{Status: 403, Body: map[string]any{"error": "this token cannot claim those runners"}}
	}
	wantActions := map[string]bool{}
	for _, a := range in.Actions {
		wantActions[strings.TrimSpace(a)] = true
	}
	return s.claimOnce(ctx, executor, in.Host, strings.TrimSpace(in.ID), runners, wantActions, in.RecipeOnly)
}

// not-a-wall: a card claimed twice, or not approved, is not run twice: record integrity
func (s *Service) claimOnce(ctx context.Context, executor, host, ref string, runners, wantActions map[string]bool, recipeOnly bool) decided {
	now := s.clock()
	var rec Approval
	var refusal *decided
	var evs []event
	err := s.store.update(func(doc *file) error {
		refusal, rec = nil, Approval{}
		evs = sweep(doc, now)
		changed := len(evs) > 0
		candidate := func(a Approval) bool {
			return a.Status == StatusApproved && runners[a.Runner] &&
				(len(wantActions) == 0 || wantActions[a.Action]) &&
				a.Execution != nil && !now.Before(a.Execution.NextAttemptAt) &&
				hostClaimable(a, host, now) && (!recipeOnly || a.Recipe != "")
		}
		var pick *Approval
		if ref != "" {
			found, ok := doc.find(ref)
			if !ok {
				refusal = &decided{Status: 404, Body: map[string]any{"error": "not found"}}
				return keepSwept(evs)
			}
			if !candidate(found) {
				refusal = &decided{Status: 409, Body: map[string]any{"error": "not claimable", "status": found.Status, "runner": found.Runner}}
				return keepSwept(evs)
			}
			pick = &found
		} else {
			for i := range doc.Approvals {
				a := doc.Approvals[i]
				if !candidate(a) {
					continue
				}
				if msg := precheck(ctx, a); msg != "" {
					a.Status, a.Error = StatusFailed, msg
					doc.put(a)
					changed = true
					evs = append(evs, event{"approval.execute", a.ID, StatusFailed, msg})
					continue
				}
				if pick == nil || a.DecidedAt.Before(pick.DecidedAt) {
					c := a
					pick = &c
				}
			}
		}
		if pick == nil {
			refusal = &decided{Status: 204}
			if changed {
				return nil
			}
			return errNoChange
		}
		if msg := precheck(ctx, *pick); msg != "" {
			pick.Status, pick.Error = StatusFailed, msg
			doc.put(*pick)
			evs = append(evs, event{"approval.execute", pick.ID, StatusFailed, msg})
			refusal = &decided{Status: 409, Body: map[string]any{"error": msg, "status": StatusFailed}}
			return nil
		}
		s.claimLocked(pick, executor, now)
		// A ticket opens one claim.
		pick.Execution.TicketHost, pick.Execution.TicketUntil = "", nil
		doc.put(*pick)
		rec = *pick
		evs = append(evs, event{"approval.claim", rec.ID, StatusRunning,
			fmt.Sprintf("executor=%s runner=%s attempt=%d", executor, rec.Runner, rec.Execution.Attempts)})
		return nil
	})
	if err != nil {
		return decided{Status: 500, Body: map[string]any{"error": "store approvals: " + err.Error()}}
	}
	if refusal != nil {
		refusal.events = evs
		return *refusal
	}
	return decided{Status: 200, events: evs, Body: map[string]any{
		"approval":          rec.public(),
		"lease_id":          rec.Execution.LeaseID,
		"lease_expires_at":  rec.Execution.LeaseExpiresAt,
		"lease_seconds":     int(leaseFor / time.Second),
		"heartbeat_seconds": int(heartbeatEvery / time.Second),
	}}
}
