package clusterops

import (
	"encoding/json"
	"errors"
	"net/http"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/cluster"
)

// The write handlers' bodies (cluster/handler.go until 2026-12-08). cluster's
// Handler keeps their names as forwarders and gives each the Service and its
// audit recorder (cluster.OpsHandler).

func HandleTriggerPostgresBackup(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	resp, err := TriggerPostgresBackup(r.Context(), c)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	if err != nil {
		resp.OK = false
		if resp.Message == "" {
			resp.Message = err.Error()
		}
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusAccepted, resp)
}

func HandleRepairPostgresWalStore(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	resp, err := RepairPostgresWalStore(r.Context(), c)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	if err != nil {
		resp.OK = false
		if resp.Message == "" {
			resp.Message = err.Error()
		}
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusAccepted, resp)
}

func HandleSweepExpiredFailedBackups(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	resp, err := SweepExpiredFailedBackupCRs(r.Context(), c)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	if err != nil {
		resp.OK = false
		if resp.Message == "" {
			resp.Message = err.Error()
		}
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func HandleEnsureBifrost(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	var req struct {
		Names []string `json:"names"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body must be {\"names\": [...]}"})
		return
	}
	resp, err := EnsureBifrostNamespaces(r.Context(), c, req.Names)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	if errors.Is(err, ErrNamespaceSelection) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeActuationResponse(w, resp, err)
}

func HandleRolloutRestart(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	var req cluster.RolloutRestartRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	resp, err := RolloutRestart(r.Context(), c, req)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

func HandleScale(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	var req cluster.ScaleRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	resp, err := Scale(r.Context(), c, req)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

func HandleDeletePod(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	namespace := chi.URLParam(r, "namespace")
	name := chi.URLParam(r, "name")
	resp, err := DeletePod(r.Context(), c, namespace, name)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

func HandleCordonNode(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	resp, err := CordonNode(r.Context(), c, name)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

// HandleLabelNode sets and removes bifrost.io/ labels of a node; a refused
// request is 400 and never reaches the cluster.
func HandleLabelNode(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	var req LabelNodeRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
		return
	}
	if err := req.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	resp, err := LabelNode(r.Context(), c, name, req)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	if err != nil {
		resp.OK = false
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func HandleUncordonNode(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	resp, err := UncordonNode(r.Context(), c, name)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

func HandleDrainNode(c *cluster.Service, record cluster.AuditRecorder, w http.ResponseWriter, r *http.Request) {
	name := chi.URLParam(r, "name")
	var req cluster.DrainNodeRequest
	if r.ContentLength > 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid request body"})
			return
		}
	}
	resp, err := DrainNode(r.Context(), c, name, req)
	record(r, resp.Action, resp.Target, auditStatus(err), resp.Message)
	writeActuationResponse(w, resp, err)
}

func writeActuationResponse(w http.ResponseWriter, resp cluster.ActuationResponse, err error) {
	if err != nil {
		resp.OK = false
		if resp.Message == "" {
			resp.Message = err.Error()
		}
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func auditStatus(err error) string {
	if err != nil {
		return "failed"
	}
	return "ok"
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
