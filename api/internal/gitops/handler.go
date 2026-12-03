package gitops

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

type Handler struct {
	svc   *Service
	audit *actuation.AuditLog
}

func NewHandler(cfg *config.Config, audit *actuation.AuditLog, kube Kube) *Handler {
	entry := cfg.DefaultCluster()
	return &Handler{svc: NewService(entry, kube), audit: audit}
}

// Service returns the underlying gitops service for reuse by other packages.
func (h *Handler) Service() *Service { return h.svc }

func (h *Handler) HandleApps(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, h.svc.Apps(r.Context()))
}

func (h *Handler) HandleSyncApp(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "application name required"})
		return
	}
	resp, err := h.svc.SyncApplication(r.Context(), name)
	status := "ok"
	if err != nil {
		status = "failed"
	}
	if h.audit != nil {
		h.audit.Record(r, resp.Action, resp.Target, status, resp.Message)
	}
	if err != nil {
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

// wall: gitops.rollback.auto_synced law: LAW-6 一 guards: a rollback of a self-syncing Argo CD application that reads as done while Argo CD syncs it straight back, a regret medicine that undoes nothing revoke: when rollback suspends automated sync itself, or no application syncs automatically reviewed: 2026-12-02 basis: wall_blocks
func (h *Handler) HandleRollbackApp(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSpace(chi.URLParam(r, "name"))
	if name == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "application name required"})
		return
	}
	var req RollbackRequest
	if r.ContentLength > 0 {
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "invalid JSON body"})
			return
		}
	}
	resp, err := h.svc.RollbackApplication(r.Context(), name, req.Revision)
	status := "ok"
	if err != nil {
		status = "failed"
	}
	if h.audit != nil {
		h.audit.Record(r, resp.Action, resp.Target, status, resp.Message)
	}
	if errors.Is(err, ErrAutoSynced) {
		wallrefusal.Mark(r.Context(), "gitops.rollback.auto_synced")
		writeJSON(w, http.StatusConflict, resp)
		return
	}
	if err != nil {
		writeJSON(w, http.StatusBadGateway, resp)
		return
	}
	writeJSON(w, http.StatusOK, resp)
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}
