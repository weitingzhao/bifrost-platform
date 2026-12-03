package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/ownernotice"
	deliveryassembly "github.com/weitingzhao/bifrost-platform/api/internal/delivery/assembly"
	"net/http"
	"path/filepath"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actions"
	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/approvals"
	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
	"github.com/weitingzhao/bifrost-platform/api/internal/workactions"
)

const releasePolicyCheckInterval = time.Hour

// releasePolicyNotice is owner-written. It has no fallback: a hidden
// character in it is posted as the stock withheld title.
func releasePolicyNotice(title, message string) ownerassembly.NoticeMessage {
	return ownerassembly.NoticeMessage{Title: title, Message: message, Kind: "release_policy"}
}

// recordDeployed reads the release records of a pipeline
// (deliveryassembly.ReleasesService.List is newest first).
type recordDeployed struct {
	svc *deliveryassembly.ReleasesService
}

// Shipped is every retained record of the pipeline. Each one succeeded: the
// recorder writes a record only for a run that did (deliveryassembly.ReleasesService.Tick).
func (d recordDeployed) Shipped(ctx context.Context, pipeline string) ([]releasepolicy.Shipment, error) {
	recs, err := d.svc.List(ctx)
	if err != nil {
		return nil, err
	}
	var out []releasepolicy.Shipment
	for _, r := range recs {
		if r.Pipeline != pipeline {
			continue
		}
		repos := make(map[string]string, len(r.Repos))
		for name, b := range r.Repos {
			repos[name] = b.SHA
		}
		out = append(out, releasepolicy.Shipment{Repos: repos, Succeeded: true})
	}
	return out, nil
}

// Deployed takes the deployed commits from the newest record.

func (d recordDeployed) Deployed(ctx context.Context, pipeline string) (map[string]string, []string, error) {
	recs, err := d.svc.List(ctx)
	if err != nil {
		return nil, nil, err
	}
	for _, r := range recs {
		if r.Pipeline != pipeline {
			continue
		}
		out := make(map[string]string, len(r.Repos))
		for name, b := range r.Repos {
			out[name] = b.SHA
		}
		return out, append([]string(nil), r.Missing...), nil
	}
	return nil, nil, nil
}

// wireReleasePolicy builds the engine, hooks it into approval creation and,
// in the workers role, starts the hourly expiry reminders.
func (s *Server) wireReleasePolicy(releasesSvc *deliveryassembly.ReleasesService, dataDir string, runsWorkers bool) {
	facts := s.delivery.PolicyFacts()
	s.releasePolicy = releasepolicy.New(releasepolicy.Deps{
		ConfigMaps: facts,
		Writer:     facts,
		Git:        facts,
		CI:         facts,
		Window:     facts,
		Deployed:   recordDeployed{svc: releasesSvc},
		Plans: policyPlans{summarize: func(ctx context.Context, planID string) (workactions.Summary, error) {
			if s.work == nil || s.work.Svc == nil {
				return workactions.Summary{}, errors.New("the manifest actions are not wired")
			}
			return s.work.Svc.Summarize(ctx, planID)
		}},
		Live: policyLive{managers: func(ctx context.Context, namespace, kind, name string) ([]workactions.ManagedBy, bool, error) {
			if s.work == nil || s.work.Svc == nil {
				return nil, false, errors.New("the manifest actions are not wired")
			}
			return s.work.Svc.LiveManagers(ctx, namespace, kind, name)
		}},
		Migrations: ownMigrations{s},
		StatePath:  filepath.Join(dataDir, "release-policy-freeze"),
		Anchor:     releasepolicy.PolicyAnchors(),
	})
	s.approvals.SetAutoApprover(s.releasePolicyApprover())
	if runsWorkers && releasepolicy.RemindersWanted() {
		releasepolicy.NewChecker(s.releasePolicy, func() int { return pendingReleases(s.approvals) },
			func(ctx context.Context, title, message string) error {
				if err := ownerassembly.Notify(ctx, releasePolicyNotice(title, message)); err != nil {
					return err
				}
				st := s.releasePolicy.Status(ctx)
				s.sayOwnerNotice(ctx, ownernotice.Policy(st.PolicyID, st.Valid))
				return nil
			},
			filepath.Join(dataDir, "release-policy-reminders"),
		).Start(context.Background(), releasePolicyCheckInterval)
	}
}

// releasePolicyApprover answers POST /api/v1/approvals for tier C: a policy
// id sends the caller to the direct route, where guard decides again.
func (s *Server) releasePolicyApprover() approvals.AutoApprover {
	return func(ctx context.Context, action string, tier actions.Tier, params map[string]any) string {
		if s.releasePolicy == nil {
			return ""
		}
		if d := s.releasePolicy.Decide(ctx, action, releasepolicy.Tier(tier), params); d.Auto {
			return d.PolicyID
		}
		return ""
	}
}

func pendingReleases(svc *approvals.Service) int {
	n := 0
	for _, a := range svc.Pending() {
		if a.Action == "start_pipeline_run" {
			n++
		}
	}
	return n
}

// autoApprove decides a tier C direct call on the signed policy and audits an
// approval. false means the call keeps needing a manual approval; reasons say why.
func (s *Server) autoApprove(r *http.Request, id string, tier actions.Tier, params map[string]any) (bool, []string) {
	if s.releasePolicy == nil || (id != "start_pipeline_run" && id != "apply_manifest" && id != migrationActionID) {
		return false, nil
	}
	d := s.releasePolicy.Decide(r.Context(), id, releasepolicy.Tier(tier), params)
	if id != "start_pipeline_run" && d.PolicyID == "" {
		// No signed policy judges applies or migrations (the engine names a
		// policy id only when one has an apply section, or ddl_reversible):
		// the answer is the one from before they existed, without reasons.
		return false, nil
	}
	if t := traceFrom(r.Context()); t != nil {
		t.Decision = map[string]any{"mode": "signed_policy", "decision": d}
	}
	if !d.Auto {
		return false, d.Reasons
	}
	if s.audit != nil {
		target := d.Pipeline
		if id == "apply_manifest" {
			target = d.Plan
		}
		if id == migrationActionID {
			target = text(params["commit"])
		}
		s.audit.Record(r, "release_policy.auto_approve", id+" "+target, "approved",
			"auto-approved "+decisionDetail(r, d))
	}
	return true, nil
}

func decisionDetail(r *http.Request, d releasepolicy.Decision) string {
	out := fmt.Sprintf("policy_id=%s requester=%s sha=%s clauses=%s", d.PolicyID, policyRequester(r), d.SHAText(), d.ClauseText())
	if len(d.AdditiveDDL) > 0 {
		out += " additive_ddl=" + strings.Join(d.AdditiveDDL, ",")
	}
	if len(d.ReversibleDDL) > 0 {
		out += " ddl_reversible=" + strings.Join(d.ReversibleDDL, ",")
	}
	if len(d.SelfCheckedAnchors) > 0 {
		out += " trust_anchor_self_checked=" + strings.Join(d.SelfCheckedAnchors, ",")
	}
	if d.Path != "" {
		out += " path=" + d.Path
	}
	// LAW-6's first step (2026-11-23): what a rollback of this release
	// leaves in place, counted from these records; "none" when nothing.
	if d.Reversal != nil {
		stays := "none"
		if len(d.Reversal.Stays) > 0 {
			stays = strings.Join(d.Reversal.Stays, "; ")
		}
		out += " reversal_stays=" + stays
	}
	if len(d.Reasons) > 0 {
		out += " reasons=" + strings.Join(d.Reasons, "; ")
	}
	return out
}

const tierBPolicyTimeout = 20 * time.Second

// checkTierBRelease runs before a tier B start_pipeline_run. A freeze that
// someone set refuses it (true: the response is written). Otherwise, while a
// signed policy is in force, the policy is evaluated and audited, and the run
// goes ahead either way: tier B never needed an approval, and the STG release
// is where the policy's facts are first exercised before PROD relies on them.
// wall: assembly.tier-b-release law: LAW-6 二 reviewed: 2026-12-02 guards: a release run directly that the signed rules do not cover revoke: never: direct releases rest on the signed rules
func (s *Server) checkTierBRelease(w http.ResponseWriter, r *http.Request, id string, params map[string]any) bool {
	name := strings.TrimSpace(fmt.Sprint(params["name"]))
	if s.releasePolicy == nil || id != "start_pipeline_run" || !releasepolicy.ReleasePipeline(name) {
		return false
	}
	ctx, cancel := context.WithTimeout(r.Context(), tierBPolicyTimeout)
	defer cancel()
	if frozen, reason := s.releasePolicy.FreezeSet(ctx); frozen {
		if s.audit != nil {
			s.audit.Record(r, "release_policy.frozen", id+" "+name, "refused", reason)
		}
		writeJSON(w, http.StatusConflict, map[string]string{
			"error":    "releases are frozen",
			"action":   id,
			"freeze":   reason,
			"unfreeze": releasepolicy.UnfreezeCommand,
		})
		return true
	}
	d := s.releasePolicy.Evaluate(ctx, id, params)
	if t := traceFrom(r.Context()); t != nil {
		t.Decision = map[string]any{"mode": "direct_tier_b", "decision": d}
	}
	if d.PolicyID != "" && s.audit != nil {
		result := "not covered"
		if d.Auto {
			result = "covered"
		}
		s.audit.Record(r, "release_policy.check", id+" "+name, result, decisionDetail(r, d))
	}
	return false
}

// handleReleasePolicyCheck answers what the direct start_pipeline_run route
// would decide for one request, with every reason (releasepolicy's Check
// judges; this reads the request). It starts nothing, creates no approval and
// writes no audit record. The query carries what the run request's body
// would: revision, tag, who, and params as a JSON object. The parameters go
// through the action's own Extract, so the answer is the direct route's for
// the same request at this moment; the window, the newest records and CI can
// all change before the real call.
func (s *Server) handleReleasePolicyCheck(w http.ResponseWriter, r *http.Request) {
	const id = "start_pipeline_run"
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	act, ok := actions.ByID(id)
	if !ok {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": id + " is not in the action catalog"})
		return
	}
	q := r.URL.Query()
	body := map[string]any{}
	for _, key := range []string{"revision", "tag", "who"} {
		if v := strings.TrimSpace(q.Get(key)); v != "" {
			body[key] = v
		}
	}
	if raw := strings.TrimSpace(q.Get("params")); raw != "" {
		var inner map[string]string
		if err := json.Unmarshal([]byte(raw), &inner); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "params must be a JSON object of strings"})
			return
		}
		body["params"] = inner
	}
	raw, err := json.Marshal(body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	params, err := act.Extract(r, raw)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if missing := act.Missing(params); missing != "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing " + missing})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), tierBPolicyTimeout)
	defer cancel()
	tier := act.TierOf(ctx, params)
	name := strings.TrimSpace(fmt.Sprint(params["name"]))
	writeJSON(w, http.StatusOK, s.releasePolicy.Check(ctx, id, releasepolicy.Tier(tier), tier.NeedsApproval(), name, params))
}

func (s *Server) auditRecorder() releasepolicy.Audit {
	return func(r *http.Request, action, target, result, detail string) {
		if s.audit != nil {
			s.audit.Record(r, action, target, result, detail)
		}
	}
}

func (s *Server) handleReleasePolicyInstall(w http.ResponseWriter, r *http.Request) {
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	s.releasePolicy.HandleInstall(s.auditRecorder())(w, r)
}

func (s *Server) handleReleasePolicyStage(w http.ResponseWriter, r *http.Request) {
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	s.releasePolicy.HandleStage(s.auditRecorder())(w, r)
}

func (s *Server) handleReleaseFreeze(w http.ResponseWriter, r *http.Request) {
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	s.releasePolicy.HandleFreeze(s.auditRecorder())(w, r)
}

func (s *Server) handleReleaseUnfreeze(w http.ResponseWriter, r *http.Request) {
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	s.releasePolicy.HandleUnfreeze(s.auditRecorder())(w, r)
}

func policyRequester(r *http.Request) string {
	if v := strings.TrimSpace(r.Header.Get(approvals.SessionHeader)); v != "" {
		return v
	}
	if name := actuation.PrincipalFromContext(r.Context()).Name; name != "" {
		return name
	}
	return "unknown"
}

func (s *Server) handleReleasePolicy(w http.ResponseWriter, r *http.Request) {
	if s.releasePolicy == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "release policy not wired"})
		return
	}
	s.releasePolicy.HandleStatus(w, r)
}
