package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/guardhint"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/hostdeploy"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"

	"github.com/go-chi/chi/v5"
	apierrors "k8s.io/apimachinery/pkg/api/errors"

	ownerassembly "github.com/weitingzhao/bifrost-platform/api/internal/owner/assembly"
	"github.com/weitingzhao/bifrost-platform/api/internal/probe"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// executorContextKey is unexported. An HTTP request cannot construct it, and
// only invokeAction sets it. C and D direct calls therefore cannot present it.
type executorContextKey struct{}

func withExecutor(ctx context.Context) context.Context {
	return context.WithValue(ctx, executorContextKey{}, true)
}

func fromExecutor(ctx context.Context) bool {
	ok, _ := ctx.Value(executorContextKey{}).(bool)
	return ok
}

// guard lets B and X calls through. X stays on the existing handler so the
// TD-222 D10 daemon scale-up refusal is unchanged. C and D direct calls return
// 403. The approval executor calls the handler with withExecutor; apart from
// that marker, only a tier C release covered by the Owner's signed release
// policy (and no freeze) gets past this gate, and that is audited.
func (s *Server) guard(id string, next http.HandlerFunc) http.HandlerFunc {
	return s.tracedAction(id, s.guardUntraced(id, next))
}

// wall: assembly.action-through-executor law: LAW-6 二 reviewed: 2026-12-02 guards: an action run without the executor's trace and record revoke: never: every catalogued action rests on it
func (s *Server) guardUntraced(id string, next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// Fail closed (2026-11-16, found by the decoupling line): a body that
		// cannot be read, an id the catalog does not know, or params that do not
		// parse or miss a required one used to reach the handler unjudged, so a
		// C or D route could run without an approval.
		raw, err := readAndRestore(r)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "request body could not be read", "action": id})
			return
		}
		act, ok := ownerassembly.ActionsByID(id)
		if !ok {
			writeJSON(w, http.StatusInternalServerError, map[string]string{"error": "action is not in the catalog", "action": id})
			return
		}
		params, err := act.Extract(r, raw)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error(), "action": id})
			return
		}
		if miss := act.Missing(params); miss != "" {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "missing param: " + miss, "action": id})
			return
		}
		tier := act.TierOf(r.Context(), params)
		if t := traceFrom(r.Context()); t != nil && !fromExecutor(r.Context()) {
			t.Decision = map[string]any{"tier": tier, "needs_approval": tier.NeedsApproval()}
		}
		if fromExecutor(r.Context()) {
			next(w, r)
			return
		}
		// From here the call is the caller's own and is recorded when it ends
		// (action_record.go): done, refused or failed, with the law it rested on.
		sc := &statusCapture{ResponseWriter: w, keepBody: id == "apply_manifest"}
		law := "action catalog: tier " + string(tier)
		said := actionrecord.CallerWords(raw)
		defer func() {
			if sc.Header().Get(ownerassembly.ActionsNotRecordedHeader) == "" {
				s.recordDirect(r, act, params, said, law, sc.status, sc.keep)
			}
		}()
		if !tier.NeedsApproval() {
			if tier == ownerassembly.ActionsTierB && s.checkTierBRelease(sc, r, id, params) {
				return
			}
			next(sc, r)
			return
		}
		auto, reasons := s.autoApprove(r, id, tier, params)
		if auto {
			law = "signed release policy"
			next(sc, r)
			return
		}
		body := map[string]any{
			"error":  "approval required",
			"action": id,
		}
		if len(reasons) > 0 {
			body["release_policy"] = reasons
		}
		wallrefusal.Mark(r.Context(), "assembly.action-through-executor")
		writeJSON(sc, http.StatusForbidden, body)
	}
}

// guardIB dispatches the shared control route onto the catalogued action.
func (s *Server) guardIB(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		switch strings.TrimSpace(chi.URLParam(r, "action")) {
		case "reconnect":
			s.guard("ib_reconnect", next)(w, r)
		case "mode":
			s.guard("ib_mode", next)(w, r)
		case "maintenance":
			s.guard("ib_maintenance", next)(w, r)
		case "self-heal":
			s.guard("ib_self_heal", next)(w, r)
		default:
			// Not a catalogued action: refused, not handed on unjudged.
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "unknown IB control action"})
		}
	}
}

func (s *Server) lookupDaemonReplicas(ctx context.Context, namespace string) (int32, bool) {
	if s.cluster == nil {
		return 0, false
	}
	resp := s.cluster.Service().Workloads(ctx, namespace)
	if resp.Reachability != probe.ReachOK {
		return 0, false
	}
	for _, w := range resp.Workloads {
		if w.Kind == "Deployment" && w.Name == "daemon" {
			return w.DesiredReplicas, true
		}
	}
	return 0, false
}

// d10Paths is what owner_run_command is classified against: the D10
// status and the no_d10_paths globs of the signed release policy. Anything
// unreadable counts as locked and unknown, which classifies as tier X.
func (s *Server) d10Paths(ctx context.Context) ownerassembly.ActionsD10Paths {
	d := ownerassembly.ActionsD10Paths{Locked: true, Match: releasepolicy.PathMatches}
	if s.cluster != nil {
		d.Locked = !s.cluster.Service().D10Unlocked()
	}
	if s.releasePolicy != nil {
		d.Patterns, d.Known = s.releasePolicy.SignedPaths(ctx, "no_d10_paths")
	}
	// A claim that classifies as X fails the card for good, so one unreadable
	// ConfigMap must not do that: fall back to the last signed paths this
	// process read. A process that never read them stays unknown (tier X).
	d10PathsMu.Lock()
	defer d10PathsMu.Unlock()
	if d.Known {
		d10PathsLast, d10PathsSeen = d.Patterns, true
	} else if d10PathsSeen {
		d.Patterns, d.Known = d10PathsLast, true
	}
	return d
}

var (
	d10PathsMu   sync.Mutex
	d10PathsLast []string
	d10PathsSeen bool
)

func (s *Server) handlePlan(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandlePlan(w, r)
}

func (s *Server) handlePlanGet(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandleGetPlan(w, r)
}

func (s *Server) handleApply(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandleApply(w, r)
}

func (s *Server) handleCreateJob(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandleCreateJob(w, r)
}

func (s *Server) handleDeleteFinished(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandleDeleteFinished(w, r)
}

func (s *Server) handleProbe(w http.ResponseWriter, r *http.Request) {
	if s.work == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "actuation policy is not loaded"})
		return
	}
	s.work.HandleProbe(w, r)
}

func (s *Server) bindActionExecutors() {
	if s.approvals != nil {
		s.approvals.BeforeExecution = s.beginApprovalTrace
		s.approvals.AfterExecution = s.endApprovalTrace
		s.approvals.FollowUp = func(ctx context.Context, rec ownerassembly.ApprovalsApproval, result any) (any, error) {
			if s.work == nil || s.work.Svc == nil {
				return result, nil
			}
			return ownerassembly.ApprovalsFollowApplyRun(ctx, rec, result, s.work.Svc.ApplyRunOutcome, ownerassembly.ApprovalsApplyFollowEvery)
		}
	}
	ownerassembly.ActionsRegisterExecutor("owner_run_command", ownerassembly.ActionsExecuteOwnerRunCommand)
	ownerassembly.ActionsRegisterExecutor(RuleApproveAction, s.ruleApprove)
	ownerassembly.ActionsRegisterExecutor(ownerassembly.ActionsLawAmendAction, ownerassembly.ActionsExecuteLawAmend)
	ownerassembly.ActionsRegisterExecutor(ownerassembly.ActionsOwnerDecisionAction, ownerassembly.ActionsExecuteOwnerDecision)
	ownerassembly.ActionsRegisterExecutor(migrationActionID, s.runAgentrtMigration)
	// deploy_host_binary records the desired version only; the host pulls it (bus/hostdeploy).
	planes := hostdeploy.PlanesFromEnv()
	ownerassembly.ActionsSetHostRunning(func(ctx context.Context, host, _ string) string {
		base, ok := planes[host]
		if !ok {
			return ""
		}
		return hostdeploy.ReadPlane(ctx, http.DefaultClient, base).Version
	})
	ownerassembly.ActionsRegisterExecutor(ownerassembly.ActionsDeployHostBinaryAction, func(ctx context.Context, params map[string]any) (any, error) {
		if s.bus.db() == nil {
			return nil, errors.New("the event log is not available")
		}
		id := ""
		if rc := chi.RouteContext(ctx); rc != nil {
			id = rc.URLParam("id")
		}
		d := hostdeploy.Desired{Host: text(params["host"]), Component: text(params["component"]),
			Version: text(params["version"]), Digest: text(params["digest"]), RequestID: id}
		ev, err := hostdeploy.Desire(ctx, s.bus.db(), actor.Writer{Actor: "owner"}, d)
		if err != nil {
			return nil, err
		}
		return map[string]any{"recorded": true, "event_id": ev, "desired": d,
			"converges": "the host pulls it within a minute; GET /api/v1/hosts/" + d.Host + "/desired shows running and converged"}, nil
	})
	if s.work != nil {
		svc := s.work.Svc
		svc.ObserveApply = func(ctx context.Context, summary ownerassembly.WorkSummary) {
			if t := traceFrom(ctx); t != nil {
				t.Object = map[string]any{"request": t.Object, "plan_summary": summary}
			}
		}
		ownerassembly.ActionsRegisterExecutor("apply_manifest", func(ctx context.Context, params map[string]any) (any, error) {
			out, err := svc.Apply(ctx, text(params["plan_id"]))
			return out, transientKube(err)
		})
		ownerassembly.ActionsRegisterExecutor("create_job_from_cronjob", func(ctx context.Context, params map[string]any) (any, error) {
			return svc.CreateJobFromCronJob(ctx, text(params["namespace"]), text(params["cronjob"]), "approval")
		})
		ownerassembly.ActionsRegisterExecutor("delete_finished_jobs", func(ctx context.Context, params map[string]any) (any, error) {
			return svc.DeleteFinished(ctx, text(params["namespace"]), stringList(params["names"]), text(params["label_selector"]))
		})
		ownerassembly.ActionsRegisterExecutor("run_probe_pod", func(ctx context.Context, params map[string]any) (any, error) {
			return svc.Probe(ctx, text(params["namespace"]), text(params["image"]), stringList(params["command"]), stringList(params["args"]), text(params["env_from"]), intParam(params["timeout_seconds"]), "approval")
		})
		ownerassembly.ActionsRegisterExecutor("plan_manifest", func(ctx context.Context, params map[string]any) (any, error) {
			id, err := svc.Plan(ctx, text(params["repo"]), text(params["path"]), text(params["commit"]))
			if err != nil {
				return nil, err
			}
			return map[string]any{"plan_id": id}, nil
		})
	}
	reg := func(id, method string, urlOf func(map[string]any) string, routeOf func(map[string]any) map[string]string, bodyOf func(map[string]any) any, h http.HandlerFunc) {
		// The executor calls the guarded handler. withExecutor, set inside
		// invokeAction, is what lets that call through. A direct HTTP request
		// never carries the marker.
		guarded := s.guard(id, h)
		ownerassembly.ActionsRegisterExecutor(id, func(ctx context.Context, params map[string]any) (any, error) {
			var route map[string]string
			if routeOf != nil {
				route = routeOf(params)
			}
			var body any
			if bodyOf != nil {
				body = bodyOf(params)
			}
			return invokeAction(ctx, guarded, method, urlOf(params), route, body)
		})
	}
	path := func(keys ...string) func(map[string]any) map[string]string {
		return func(p map[string]any) map[string]string {
			out := make(map[string]string, len(keys))
			for _, k := range keys {
				out[k] = text(p[k])
			}
			return out
		}
	}
	fields := func(keys ...string) func(map[string]any) any {
		return func(p map[string]any) any {
			m := map[string]any{}
			for _, k := range keys {
				if v, ok := p[k]; ok {
					m[k] = v
				}
			}
			if len(m) == 0 {
				return nil
			}
			return m
		}
	}
	fixed := func(k, v string) func(map[string]any) map[string]string {
		return func(map[string]any) map[string]string { return map[string]string{k: v} }
	}
	all := func(p map[string]any) any {
		if len(p) == 0 {
			return nil
		}
		return p
	}

	reg("start_pipeline_run", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/delivery/pipelines/" + url.PathEscape(text(p["name"])) + "/runs"
		},
		path("name"), fields("revision", "tag", "who", "params"), s.delivery.HandleStartPipelineRun)

	// The known regressions on main (bus_regressions.go): tier B, called directly; an approved card
	// (never needed for B) would run the same guarded handler.
	reg("report_regression", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/regressions" },
		nil, fields("repo", "introduced", "impact"), s.handleRegressionWrite(false))
	reg("mark_regression_fixed", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/regressions/fixed" },
		nil, fields("repo", "introduced", "fixed"), s.handleRegressionWrite(true))

	// The Owner's uses of privilege (bus/privilege): tier B, called directly.
	reg("record_privilege_use", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/privilege" },
		nil, fields("what", "stuck_because", "who", "cause"), s.busPrivilege().HandleRecord)

	// Foundation's readings (bus/acceptance, bus/guardblock): tier B, called directly.
	reg("record_acceptance_reading", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/acceptance" },
		nil, fields("ruler", "score", "items", "platform_commit", "read_at"), s.busAcceptance().HandleRecord)
	reg("record_guard_block", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/guard-blocks" },
		nil, fields("rule", "session", "host"), s.busGuardBlocks().HandleRecord)
	reg("record_guard_hint", http.MethodPost,
		func(map[string]any) string { return "/api/v1/bus/guard-hints" },
		nil, fields("hint", "session", "host", "hinted_at"), guardhint.API{DB: s.bus.db, Who: writerOf}.HandleRecord)
	// The metrics line's checkup coverage records (evalreadings/checkup): tier B, called directly.
	reg("record_checkup_coverage", http.MethodPost,
		func(map[string]any) string { return "/api/v1/readings/checkup-coverage" },
		nil, fields("item", "rule", "repo", "commit", "files_sha256", "read", "excluded", "checked_at", "session"), s.checkup.HandleRecord)
	// The law scanners' raw records (evalreadings/checkup): tier B, called directly.
	reg("record_law_scan", http.MethodPost,
		func(map[string]any) string { return "/api/v1/readings/law-scan" },
		nil, fields("scan", "rule", "repo", "commit", "checked_at", "session", "count", "of", "records", "truncated"), s.checkup.HandleLawScan)

	reg("release_window_hold", http.MethodPut,
		func(map[string]any) string { return "/api/v1/delivery/release-window" },
		nil, fields("what", "who", "reason", "ttl_minutes", "env"), s.delivery.HandlePutReleaseWindow)

	reg("release_window_release", http.MethodDelete,
		func(map[string]any) string { return "/api/v1/delivery/release-window" },
		nil, fields("who"), s.delivery.HandleDeleteReleaseWindow)

	reg("sync_mirrors", http.MethodPost,
		func(map[string]any) string { return "/api/v1/delivery/mirrors/sync" },
		nil, fields("repos", "commits"), s.delivery.HandleSyncMirrors)

	reg("request_unit_evidence", http.MethodPost,
		func(map[string]any) string { return "/api/v1/units/evidence" },
		nil, fields("repo", "commit"), s.handleUnitEvidenceRequest)

	reg("delete_pipeline_run", http.MethodDelete,
		func(p map[string]any) string {
			u := "/api/v1/delivery/runs/" + url.PathEscape(text(p["id"]))
			if ns := text(p["ns"]); ns != "" {
				u += "?ns=" + url.QueryEscape(ns)
			}
			return u
		},
		path("id"), nil, s.delivery.HandleDeletePipelineRun)

	reg("gitops_sync_app", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/gitops/apps/" + url.PathEscape(text(p["name"])) + "/sync"
		},
		path("name"), nil, s.deliveryA.HandleSyncApp)

	reg("gitops_rollback_app", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/gitops/apps/" + url.PathEscape(text(p["name"])) + "/rollback"
		},
		path("name"), fields("revision"), s.deliveryA.HandleRollbackApp)

	reg("rollout_restart_deployment", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/workloads/rollout-restart" },
		nil, fields("namespace", "kind", "name"), s.cluster.HandleRolloutRestart)

	reg("scale_deployment", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/workloads/scale" },
		nil, fields("namespace", "kind", "name", "replicas"), s.cluster.HandleScale)

	reg("delete_pod", http.MethodDelete,
		func(p map[string]any) string {
			return "/api/v1/cluster/workloads/pods/" + url.PathEscape(text(p["namespace"])) + "/" + url.PathEscape(text(p["name"]))
		},
		path("namespace", "name"), nil, s.cluster.HandleDeletePod)

	reg("cordon_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/cordon"
		},
		path("name"), nil, s.cluster.HandleCordonNode)
	reg("label_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/labels"
		},
		path("name"), fields("set", "remove"), s.cluster.HandleLabelNode)
	reg("uncordon_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/uncordon"
		},
		path("name"), nil, s.cluster.HandleUncordonNode)
	reg("drain_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/drain"
		},
		path("name"), fields("force", "delete_local_data", "grace_period_seconds"), s.cluster.HandleDrainNode)
	reg("poweroff_compute_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/poweroff"
		},
		path("name"), nil, s.cluster.HandlePowerOffNode)
	reg("restart_k3s_service", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/restart-k3s"
		},
		path("name"), nil, s.cluster.HandleRestartK3sNode)
	reg("wake_compute_node", http.MethodPost,
		func(p map[string]any) string {
			return "/api/v1/cluster/nodes/" + url.PathEscape(text(p["name"])) + "/wake"
		},
		path("name"), nil, s.cluster.HandleWakeNode)
	reg("trigger_cnpg_backup", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/postgres/backup" },
		nil, nil, s.cluster.HandleTriggerPostgresBackup)
	reg("repair_cnpg_wal_store", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/postgres/wal-store/repair" },
		nil, nil, s.cluster.HandleRepairPostgresWalStore)
	reg("trigger_data_clone", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/data-clone" },
		nil, all, s.cluster.HandleDataClone)
	reg("market_data_heal", http.MethodPost,
		func(map[string]any) string { return "/api/v1/plugins/market-data/api/market/doctor/heal" },
		fixed("*", "market/doctor/heal"), all, s.marketdata.HandleAPIProxy)
	reg("ib_reconnect", http.MethodPost,
		func(map[string]any) string { return "/api/v1/plugins/ib-gateway/control/reconnect" },
		fixed("action", "reconnect"), nil, s.ibgateway.HandleControl)
	reg("ib_mode", http.MethodPost,
		func(map[string]any) string { return "/api/v1/plugins/ib-gateway/control/mode" },
		fixed("action", "mode"), fields("mode"), s.ibgateway.HandleControl)
	reg("ib_maintenance", http.MethodPost,
		func(map[string]any) string { return "/api/v1/plugins/ib-gateway/control/maintenance" },
		fixed("action", "maintenance"), all, s.ibgateway.HandleControl)
	reg("ib_self_heal", http.MethodPost,
		func(map[string]any) string { return "/api/v1/plugins/ib-gateway/control/self-heal" },
		fixed("action", "self-heal"), all, s.ibgateway.HandleControl)
	reg("unifi_client_fixed_ip", http.MethodPost,
		func(map[string]any) string { return "/api/v1/network/clients/fixed-ip" },
		nil, fields("mac", "ip", "name"), s.network.HandleClientFixedIP)
	reg("unifi_firewall_apply", http.MethodPost,
		func(map[string]any) string { return "/api/v1/network/firewall/apply" },
		nil, fields("include_default_deny"), s.network.HandleFirewallApply)
	reg("sweep_failed_backups", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/postgres/backups/sweep-failed" },
		nil, nil, s.cluster.HandleSweepExpiredFailedBackups)
	reg("ensure_bifrost_namespaces", http.MethodPost,
		func(map[string]any) string { return "/api/v1/cluster/namespaces/ensure-bifrost" },
		nil, fields("names"), s.cluster.HandleEnsureBifrost)
	reg("update_data_clone_schedule", http.MethodPut,
		func(map[string]any) string { return "/api/v1/cluster/data-clone/schedule" },
		nil, all, s.cluster.HandleDataCloneSchedulePut)
	reg("market_data_delete", http.MethodDelete,
		func(p map[string]any) string {
			parts := strings.Split(strings.Trim(text(p["path"]), "/"), "/")
			for i, part := range parts {
				parts[i] = url.PathEscape(part)
			}
			return "/api/v1/plugins/market-data/api/" + strings.Join(parts, "/")
		},
		func(p map[string]any) map[string]string {
			return map[string]string{"*": strings.Trim(text(p["path"]), "/")}
		}, nil, s.marketdata.HandleAPIProxy)
}

func invokeAction(ctx context.Context, h http.HandlerFunc, method, urlPath string, routeParams map[string]string, body any) (any, error) {
	var rdr io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			return nil, err
		}
		rdr = bytes.NewReader(raw)
	}
	ctx = withExecutor(ctx)
	req, err := http.NewRequestWithContext(ctx, method, "http://platform.local"+urlPath, rdr)
	if err != nil {
		return nil, err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	rctx := chi.NewRouteContext()
	for k, v := range routeParams {
		rctx.URLParams.Add(k, v)
	}
	req = req.WithContext(context.WithValue(ctx, chi.RouteCtxKey, rctx))
	rec := httptest.NewRecorder()
	h(rec, req)
	return interpretAction(rec.Code, rec.Body.Bytes())
}

func interpretAction(code int, raw []byte) (any, error) {
	raw = bytes.TrimSpace(raw)
	var parsed any
	if len(raw) > 0 {
		if json.Unmarshal(raw, &parsed) != nil {
			parsed = string(raw)
		}
	}
	if code >= 200 && code < 300 {
		return parsed, nil
	}
	msg := actionErrText(parsed, raw, code)
	if code == http.StatusGatewayTimeout {
		if msg == "" {
			msg = "create timed out; outcome needs checking"
		}
		return nil, ownerassembly.ActionsUncertain(msg)
	}
	if transientRefusal(code, msg) {
		return nil, ownerassembly.ActionsTransient(msg)
	}
	return nil, fmt.Errorf("%s", msg)
}

// transientRefusalPrefixes are refusals returned before anything is created
// that clear without a new decision: another release holds the window, no
// window is open yet, or the window could not be read (TD-267). "REFUSED:
// missing who" is not here: the stored params can never satisfy it.
var transientRefusalPrefixes = []string{
	"REFUSED: release window held by",
	"REFUSED: no release window for",
	"REFUSED: cannot read the release window",
}

// transientRefusal: 429 / 503 from a handler, or a known release-window refusal.
// wall: assembly.action-rate law: LAW-10 三 reviewed: 2026-12-02 guards: a caller retrying an action faster than the executor takes it revoke: when the executor queues requests itself
func transientRefusal(code int, msg string) bool {
	if code == http.StatusTooManyRequests || code == http.StatusServiceUnavailable {
		return true
	}
	for _, p := range transientRefusalPrefixes {
		if strings.HasPrefix(msg, p) {
			return true
		}
	}
	return false
}

// transientKube classifies a Kubernetes error from an action executor.
// A timeout, server timeout, or cancelled context on a create does not prove
// the object is absent, so those are uncertain and are not retried. Throttling
// and an unavailable API server still mean "try again later".
func transientKube(err error) error {
	if err == nil || ownerassembly.ActionsIsTransient(err) || ownerassembly.ActionsIsUncertain(err) {
		return err
	}
	if apierrors.IsTimeout(err) || apierrors.IsServerTimeout(err) || errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded) {
		return ownerassembly.ActionsUncertain("create timed out; outcome needs checking")
	}
	if apierrors.IsTooManyRequests(err) || apierrors.IsServiceUnavailable(err) {
		return ownerassembly.ActionsTransient(err.Error())
	}
	return err
}

func actionErrText(parsed any, raw []byte, code int) string {
	if m, ok := parsed.(map[string]any); ok {
		for _, k := range []string{"error", "message"} {
			if s, ok := m[k].(string); ok && strings.TrimSpace(s) != "" {
				return s
			}
		}
	}
	if len(raw) > 0 && len(raw) < 500 {
		return string(raw)
	}
	return fmt.Sprintf("action failed: HTTP %d", code)
}

func readAndRestore(r *http.Request) ([]byte, error) {
	if r.Body == nil {
		return nil, nil
	}
	b, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, err
	}
	r.Body = io.NopCloser(bytes.NewReader(b))
	return b, nil
}

func text(v any) string {
	s, _ := v.(string)
	return strings.TrimSpace(s)
}

func stringList(v any) []string {
	switch t := v.(type) {
	case []string:
		return t
	case []any:
		out := make([]string, 0, len(t))
		for _, el := range t {
			if s, ok := el.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func intParam(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case int32:
		return int(n)
	case int64:
		return int(n)
	case float64:
		return int(n)
	default:
		return 0
	}
}
