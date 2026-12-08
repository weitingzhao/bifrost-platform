package cluster

import (
	"context"
	"fmt"
	"net/http"
	"time"
)

// ClusterOps is the compute domain's cluster write layer: node cordon,
// uncordon, drain and label; workload scale, rollout restart and pod delete;
// namespace ensure; CNPG backup, WAL store repair and failed-backup sweep. It
// was this package's (actuation.go, node_lifecycle.go, node_labels.go,
// postgres_backup.go, postgres_wal_repair.go and the handler bodies) until
// 2026-12-08 and is package clusterops now. This package declares the shape
// and the server binds clusterops (BindClusterOps); it does not import
// clusterops.
//
// The action wiring (server/actions_wire.go, trust-anchored) and the routes
// name the handlers on Handler, so each stays here as a forwarder. Each
// handler is given the Service it acts on and the audit recorder; it records
// and answers exactly as the bodies here did.
type ClusterOps struct {
	// RolloutRestart and Scale are the Service methods of the same names,
	// which ibgateway and devsession call through their Kube ports.
	RolloutRestart func(ctx context.Context, s *Service, req RolloutRestartRequest) (ActuationResponse, error)
	Scale          func(ctx context.Context, s *Service, req ScaleRequest) (ActuationResponse, error)

	HandleTriggerPostgresBackup     OpsHandler
	HandleRepairPostgresWalStore    OpsHandler
	HandleSweepExpiredFailedBackups OpsHandler
	HandleEnsureBifrost             OpsHandler
	HandleRolloutRestart            OpsHandler
	HandleScale                     OpsHandler
	HandleDeletePod                 OpsHandler
	HandleCordonNode                OpsHandler
	HandleLabelNode                 OpsHandler
	HandleUncordonNode              OpsHandler
	HandleDrainNode                 OpsHandler
}

// OpsHandler is one write handler of ClusterOps.
type OpsHandler func(s *Service, audit AuditRecorder, w http.ResponseWriter, r *http.Request)

// AuditRecorder records one action in the audit log (Handler.recordAudit).
type AuditRecorder func(r *http.Request, action, target, status, detail string)

// clusterOps is bound once, at start-up, as computeNodes is.
var clusterOps ClusterOps

// BindClusterOps sets compute's cluster write layer. Without it every write
// handler answers 503 and changes nothing, and RolloutRestart and Scale
// refuse with an error.
func BindClusterOps(o ClusterOps) { clusterOps = o }

// errClusterOpsUnbound is what an unbound write answers.
const errClusterOpsUnbound = "the cluster write layer is not wired to this server (cluster.BindClusterOps)"

// RolloutRestart forwards to compute's rollout restart of a Deployment.
func (s *Service) RolloutRestart(ctx context.Context, req RolloutRestartRequest) (ActuationResponse, error) {
	if clusterOps.RolloutRestart == nil {
		return unboundOps("rollout-restart", req.Target())
	}
	return clusterOps.RolloutRestart(ctx, s, req)
}

// Scale forwards to compute's scale of a Deployment.
func (s *Service) Scale(ctx context.Context, req ScaleRequest) (ActuationResponse, error) {
	if clusterOps.Scale == nil {
		return unboundOps("scale", req.Target())
	}
	return clusterOps.Scale(ctx, s, req)
}

func unboundOps(action, target string) (ActuationResponse, error) {
	err := fmt.Errorf("%s", errClusterOpsUnbound)
	return ActuationResponse{OK: false, Action: action, Target: target, Message: err.Error(), GeneratedAt: time.Now().UTC()}, err
}

// forwardOps answers 503 when nothing is bound: nothing is changed and
// nothing is recorded.
func (h *Handler) forwardOps(next OpsHandler, w http.ResponseWriter, r *http.Request) {
	if next == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": errClusterOpsUnbound})
		return
	}
	next(h.svc, h.recordAudit, w, r)
}

func (h *Handler) HandleTriggerPostgresBackup(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleTriggerPostgresBackup, w, r)
}

func (h *Handler) HandleRepairPostgresWalStore(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleRepairPostgresWalStore, w, r)
}

func (h *Handler) HandleSweepExpiredFailedBackups(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleSweepExpiredFailedBackups, w, r)
}

func (h *Handler) HandleEnsureBifrost(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleEnsureBifrost, w, r)
}

func (h *Handler) HandleRolloutRestart(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleRolloutRestart, w, r)
}

func (h *Handler) HandleScale(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleScale, w, r)
}

func (h *Handler) HandleDeletePod(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleDeletePod, w, r)
}

func (h *Handler) HandleCordonNode(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleCordonNode, w, r)
}

// HandleLabelNode sets and removes bifrost.io/ labels of a node.
func (h *Handler) HandleLabelNode(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleLabelNode, w, r)
}

func (h *Handler) HandleUncordonNode(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleUncordonNode, w, r)
}

func (h *Handler) HandleDrainNode(w http.ResponseWriter, r *http.Request) {
	h.forwardOps(clusterOps.HandleDrainNode, w, r)
}
