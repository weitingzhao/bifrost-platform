package cluster

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// Origin: 2026-12-08, the cluster write layer moved to package clusterops;
// the action wiring (server/actions_wire.go, trust-anchored) and the routes
// still name its handlers on this Handler, which now forward to what the
// server binds. Unbound they must refuse and change nothing, and the Service's
// RolloutRestart and Scale must refuse; the bound case is the positive control.
func TestClusterOpsForwardersRefuseUnboundAndForwardBound(t *testing.T) {
	BindClusterOps(ClusterOps{})
	t.Cleanup(func() { BindClusterOps(ClusterOps{}) })
	h := &Handler{svc: NewService(nil)}
	handlers := map[string]http.HandlerFunc{
		"trigger_cnpg_backup": h.HandleTriggerPostgresBackup, "repair_cnpg_wal_store": h.HandleRepairPostgresWalStore,
		"sweep_failed_backups": h.HandleSweepExpiredFailedBackups, "ensure_bifrost_namespaces": h.HandleEnsureBifrost,
		"rollout_restart_deployment": h.HandleRolloutRestart, "scale_deployment": h.HandleScale, "delete_pod": h.HandleDeletePod,
		"cordon_node": h.HandleCordonNode, "label_node": h.HandleLabelNode, "uncordon_node": h.HandleUncordonNode, "drain_node": h.HandleDrainNode,
	}
	for name, handle := range handlers {
		rec := httptest.NewRecorder()
		handle(rec, httptest.NewRequest(http.MethodPost, "/api/v1/cluster/x", strings.NewReader(`{}`)))
		if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "cluster.BindClusterOps") {
			t.Fatalf("%s unbound: %d %s", name, rec.Code, rec.Body.String())
		}
	}
	if resp, err := h.svc.Scale(t.Context(), ScaleRequest{Namespace: "bifrost-dev", Kind: "Deployment", Name: "api", Replicas: 1}); err == nil || resp.OK {
		t.Fatalf("Scale unbound: %+v %v", resp, err)
	}
	if resp, err := h.svc.RolloutRestart(t.Context(), RolloutRestartRequest{Namespace: "bifrost-dev", Kind: "Deployment", Name: "api"}); err == nil || resp.OK {
		t.Fatalf("RolloutRestart unbound: %+v %v", resp, err)
	}

	var called []string
	mark := func(name string) OpsHandler {
		return func(s *Service, record AuditRecorder, w http.ResponseWriter, r *http.Request) {
			if s != h.svc || record == nil {
				t.Fatalf("%s: not given the handler's service and recorder", name)
			}
			called = append(called, name)
			w.WriteHeader(http.StatusOK)
		}
	}
	BindClusterOps(ClusterOps{
		HandleTriggerPostgresBackup: mark("trigger_cnpg_backup"), HandleRepairPostgresWalStore: mark("repair_cnpg_wal_store"),
		HandleSweepExpiredFailedBackups: mark("sweep_failed_backups"), HandleEnsureBifrost: mark("ensure_bifrost_namespaces"),
		HandleRolloutRestart: mark("rollout_restart_deployment"), HandleScale: mark("scale_deployment"), HandleDeletePod: mark("delete_pod"),
		HandleCordonNode: mark("cordon_node"), HandleLabelNode: mark("label_node"), HandleUncordonNode: mark("uncordon_node"), HandleDrainNode: mark("drain_node"),
	})
	for name, handle := range handlers {
		called = nil
		rec := httptest.NewRecorder()
		handle(rec, httptest.NewRequest(http.MethodPost, "/api/v1/cluster/x", strings.NewReader(`{}`)))
		if rec.Code != http.StatusOK || len(called) != 1 || called[0] != name {
			t.Fatalf("%s bound: %d, called %v", name, rec.Code, called)
		}
	}
}
