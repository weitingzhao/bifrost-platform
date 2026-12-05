package approvals

import (
	"context"
	"encoding/json"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/versionedread"
	"io"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/assessmentview"
)

// SessionHeader is the caller identity stored as requester.
const SessionHeader = "X-Bifrost-Session"

// Mount registers the catalog and approval routes on an /api/v1 router.
// {id} is an approval id or its number ("57", "#57").
func Mount(r chi.Router, auth *actuation.AuthService, svc *Service) {
	r.Get("/actions", actions.HandleList)
	r.Group(func(r chi.Router) {
		r.Use(auth.Require(actuation.RoleViewer))
		r.Post("/actions/{id}/classify", actions.HandleClassify)
		r.With(versionedread.Middleware).Get("/approvals", svc.HandleList)
		r.With(versionedread.Middleware).Get("/approvals/{id}", svc.HandleGet)
	})
	r.Group(func(r chi.Router) {
		r.Use(auth.Require(actuation.RoleOperator))
		r.Post("/approvals", svc.HandleCreate)
		r.Post("/approvals/{id}/withdraw", svc.HandleWithdraw)
	})
	r.Group(func(r chi.Router) {
		r.Use(auth.Require(actuation.RoleAdmin))
		r.Post("/approvals/{id}/approve", svc.HandleApprove)
		r.Post("/approvals/{id}/reject", svc.HandleReject)
		r.Post("/approvals/{id}/resolve", svc.HandleResolve)
		r.Post("/approvals/{id}/ticket", svc.HandleTicket)
	})
	r.Group(func(r chi.Router) {
		r.Use(auth.RequireAny(actuation.RoleExecutor, actuation.RoleAdmin))
		r.Post("/approvals/claim", svc.HandleClaim)
		r.Post("/approvals/{id}/heartbeat", svc.HandleHeartbeat)
		r.Post("/approvals/{id}/result", svc.HandleResult)
	})
}

// wall: approvals.create.inline_gpu law: LAW-6 二 guards: an inline shutdown confirmation by anyone but the Owner revoke: when hardware cards leave LAW-6 二 3 (LAW-15 一) reviewed: 2026-12-02
func (s *Service) HandleCreate(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Action            string         `json:"action"`
		Params            map[string]any `json:"params"`
		Reason            string         `json:"reason"`
		Rollback          string         `json:"rollback"`
		RequesterThread   string         `json:"requester_thread"`
		WorkID            string         `json:"work_id"`
		OwnerClass        string         `json:"owner_class"`
		Drill             bool           `json:"drill"`
		InlineGPUShutdown bool           `json:"inline_gpu_shutdown"`
	}
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if body.InlineGPUShutdown && (actuation.PrincipalFromContext(r.Context()).Role != actuation.RoleAdmin ||
		body.Action != "poweroff_compute_node" || len(body.Params) != 1 || !s.inlinePowerOff(body.Params["name"]) || body.Drill) {
		writeJSON(w, http.StatusForbidden, map[string]string{"error": "inline confirmation is only available to an admin shutting down the on-demand compute node"})
		return
	}
	res := s.createWith(r.Context(), createInput{
		Requester:         requester(r),
		Action:            body.Action,
		Reason:            body.Reason,
		Rollback:          body.Rollback,
		Params:            body.Params,
		Thread:            body.RequesterThread,
		WorkID:            body.WorkID,
		OwnerClass:        body.OwnerClass,
		Drill:             body.Drill,
		InlineGPUShutdown: body.InlineGPUShutdown,
	})
	if res.Status == http.StatusCreated {
		a := res.Approval
		detail := fmt.Sprintf("number=%d action=%s tier=%s runner=%s requester=%s drill=%t", a.Number, a.Action, a.Tier, a.Runner, a.Requester, a.Drill)
		if a.Recipe != "" {
			detail += fmt.Sprintf(" recipe=%s class=%s decided_by=%s", a.Recipe, a.RecipeClass, a.DecidedBy)
		}
		s.writeAudit(r, []event{{"approval.create", a.ID, a.Status, detail}})
		// The first notice goes out on the bus's approval.card.created
		// (NotifyCreated), or from the approvals loop if that does not come.
		writeJSON(w, http.StatusCreated, map[string]any{
			"id":          a.ID,
			"number":      a.Number,
			"action":      a.Action,
			"tier":        a.Tier,
			"params_hash": a.ParamsHash,
			"status":      a.Status,
			"requester":   a.Requester,
			"expires_at":  a.ExpiresAt,
			"env":         a.Env,
			"summary":     a.Summary,
			"runner":      a.Runner,
			"drill":       a.Drill,
			"track":       TrackOf(a.Action),
			"owner_class": a.OwnerClass,
			"to_owner":    toOwnerNote(a),
		})
		return
	}
	writeJSON(w, res.Status, res.Body)
}

func (s *Service) HandleList(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	status := strings.TrimSpace(q.Get("status"))
	if status == "" {
		status = StatusPending
	}
	track := strings.TrimSpace(q.Get("track"))
	if track != "" && track != TrackLaw && track != TrackDaily {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "track must be law or daily"})
		return
	}
	limit := 0
	if raw := strings.TrimSpace(q.Get("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err != nil || n < 1 {
			writeJSON(w, http.StatusBadRequest, map[string]any{"error": "limit must be a positive integer"})
			return
		}
		limit = n
	}
	view := strings.TrimSpace(q.Get("view"))
	if view != "" && view != viewSummary {
		writeJSON(w, http.StatusBadRequest, map[string]any{"error": "view must be summary"})
		return
	}
	item := strings.TrimSpace(q.Get("item"))
	key := status + "\x00" + track + "\x00" + item + "\x00" + strconv.Itoa(limit) + "\x00" + view
	code, body := s.cachedList(r.Context(), key, func(ctx context.Context) (int, any) {
		code, body := s.listAnswer(ctx, status, track, item, limit)
		if view == viewSummary && code == http.StatusOK {
			body = summarized(body)
		}
		return code, body
	})
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_, _ = w.Write(body)
}

// listAnswer builds the list answer: newest first, at most limit cards when
// limit > 0.
func (s *Service) listAnswer(ctx context.Context, status, track, item string, limit int) (int, any) {
	list, code, body := s.list(status)
	if code != http.StatusOK {
		return code, body
	}
	if track != "" {
		kept := list[:0:0]
		for _, a := range list {
			if TrackOf(a.Action) == track {
				kept = append(kept, a)
			}
		}
		list = kept
	}
	// item: the executed owner_decision cards whose scope names it
	// (ISSUE-105), whatever status was asked for.
	if item != "" {
		if status != "all" {
			if list, code, body = s.list("all"); code != http.StatusOK {
				return code, body
			}
		}
		kept := list[:0:0]
		for _, a := range list {
			if namesItem(a, item) {
				kept = append(kept, a)
			}
		}
		list = kept
	}
	if limit > 0 && len(list) > limit {
		list = list[:limit]
	}
	ids := make([]string, 0, len(list))
	for _, a := range list {
		if a.Number > 0 {
			ids = append(ids, strconv.Itoa(a.Number))
		}
	}
	snapshots := assessmentview.ReadList(ctx, ids, s.Assessment)
	out := make([]any, 0, len(list))
	for _, a := range list {
		if snapshot, ok := snapshots[strconv.Itoa(a.Number)]; ok {
			out = append(out, assessmentResponse{a.public(), snapshot})
		} else {
			out = append(out, a.public())
		}
	}
	return http.StatusOK, map[string]any{"approvals": out}
}

func (s *Service) HandleGet(w http.ResponseWriter, r *http.Request) {
	rec, ok := s.get(chi.URLParam(r, "id"))
	if !ok {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "not found"})
		return
	}
	writeJSON(w, http.StatusOK, s.assessmentView(r, rec.public()))
}

func (s *Service) HandleApprove(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Channel       string          `json:"channel"`
		ConfirmNumber json.RawMessage `json:"confirm_number"`
		ApprovalLine  string          `json:"approval_line"`
		ParamsHash    string          `json:"params_hash"`
	}
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	confirm, err := confirmNumber(body.ConfirmNumber)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	ref := chi.URLParam(r, "id")
	out := s.approveWith(r.Context(), ref, approveInput{
		Channel:      body.Channel,
		Confirm:      confirm,
		ApprovalLine: body.ApprovalLine,
		ParamsHash:   body.ParamsHash,
		By:           decider(r),
	})
	if out.Status == http.StatusOK || out.Status == http.StatusAccepted {
		id, _ := out.Body["id"].(string)
		s.writeAudit(r, []event{{"approval.approve", id, StatusApproved, "channel=" + strings.TrimSpace(body.Channel)}})
		status, _ := out.Body["status"].(string)
		switch status {
		case StatusExecuted, StatusFailed:
			detail := status
			if errText, _ := out.Body["error"].(string); errText != "" {
				detail = errText
			}
			s.writeAudit(r, []event{{"approval.execute", id, status, detail}})
		case StatusApproved:
			runner, _ := out.Body["runner"].(string)
			detail := "runner=" + runner
			if refusal, _ := out.Body["last_refusal"].(string); refusal != "" {
				detail += " refusal=" + refusal
			}
			s.writeAudit(r, []event{{"approval.queue", id, StatusApproved, detail}})
		case StatusUnknown:
			detail, _ := out.Body["error"].(string)
			if detail == "" {
				detail = StatusUnknown
			}
			s.writeAudit(r, []event{{"approval.unknown", id, StatusUnknown, detail}})
		}
	}
	writeJSON(w, out.Status, out.Body)
}

// confirmNumber accepts 57, "57" and "#57"; nil when absent.
func confirmNumber(raw json.RawMessage) (*int, error) {
	text := strings.TrimSpace(string(raw))
	if text == "" || text == "null" {
		return nil, nil
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		s = text
	}
	n, ok := parseNumber(s)
	if !ok {
		return nil, fmt.Errorf("confirm_number must be the approval number")
	}
	return &n, nil
}

func (s *Service) HandleResolve(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Outcome string `json:"outcome"`
		Note    string `json:"note"`
	}
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	out := s.resolve(chi.URLParam(r, "id"), body.Outcome, body.Note)
	if out.Status == http.StatusOK && s.audit != nil {
		id, _ := out.Body["id"].(string)
		outcome, _ := out.Body["outcome"].(string)
		note, _ := out.Body["note"].(string)
		s.writeAudit(r, []event{{"approval.resolve", id, outcome, "outcome=" + outcome + " note=" + note}})
	}
	writeJSON(w, out.Status, out.Body)
}

func (s *Service) HandleReject(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Reason string `json:"reason"`
	}
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	out := s.rejectBy(chi.URLParam(r, "id"), body.Reason, decider(r))
	if out.Status == http.StatusOK && s.audit != nil {
		id, _ := out.Body["id"].(string)
		s.writeAudit(r, []event{{"approval.reject", id, StatusRejected, oneLine(Redact(strings.TrimSpace(body.Reason)))}})
	}
	writeJSON(w, out.Status, out.Body)
}

// HandleClaim leases the oldest approved record this token may run (or the
// one named by id). 204 when there is none.
func (s *Service) HandleClaim(w http.ResponseWriter, r *http.Request) {
	var body claimInput
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	principal := actuation.PrincipalFromContext(r.Context())
	role := principal.Role
	body.Host = hostOfPrincipal(principal.Name)
	body.RecipeOnly = role == actuation.RoleExecutor && principal.Name == recipeExecutor
	out := s.claim(r.Context(), role, body)
	s.record(r, out.events)
	if out.Status == http.StatusNoContent {
		w.WriteHeader(http.StatusNoContent)
		return
	}
	writeJSON(w, out.Status, out.Body)
}

func (s *Service) HandleHeartbeat(w http.ResponseWriter, r *http.Request) {
	var body struct {
		LeaseID string `json:"lease_id"`
	}
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	out := s.heartbeat(chi.URLParam(r, "id"), body.LeaseID)
	writeJSON(w, out.Status, out.Body)
}

func (s *Service) HandleResult(w http.ResponseWriter, r *http.Request) {
	var body resultInput
	if err := decode(r, &body); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	out := s.result(chi.URLParam(r, "id"), body)
	s.record(r, out.events)
	writeJSON(w, out.Status, out.Body)
}

// decidedByPlatform is DecidedBy for a card the platform itself closed.
const decidedByPlatform = "platform"

// decider names who approves or rejects: an admin token is the Owner's.
func decider(r *http.Request) string {
	p := actuation.PrincipalFromContext(r.Context())
	if p.Role == actuation.RoleAdmin {
		return "owner"
	}
	return p.Name
}

func requester(r *http.Request) string {
	if s := strings.TrimSpace(r.Header.Get(SessionHeader)); s != "" {
		return s
	}
	return actuation.PrincipalFromContext(r.Context()).Name
}

func decode(r *http.Request, dest any) error {
	if r.Body == nil {
		return fmt.Errorf("empty body")
	}
	dec := json.NewDecoder(io.LimitReader(r.Body, 1<<20))
	if err := dec.Decode(dest); err != nil {
		if err == io.EOF {
			return fmt.Errorf("empty body")
		}
		return fmt.Errorf("invalid json body")
	}
	return nil
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

// assessmentResponse adds advice to the HTTP view only, never to stored material.
type assessmentResponse struct {
	Approval
	Assessment map[string]any `json:"assessment"`
}

func (s *Service) assessmentView(r *http.Request, a Approval) any {
	if s.Assessment == nil || a.Number <= 0 {
		return a
	}
	return assessmentResponse{a, s.Assessment(r.Context(), strconv.Itoa(a.Number))}
}
