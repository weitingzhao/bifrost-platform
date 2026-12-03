package harnesssession

import (
	"encoding/json"
	"net/http"
	"os"
	"time"
)

// IssueForAdmin relies on the platform's existing Admin route middleware.
// wall: foundation.harness-session-cap law: LAW-10 三 reviewed: 2026-12-02 guards: an oversized session request revoke: when sessions are issued by the preview gateway only basis: wall_blocks
func IssueForAdmin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/json")
	r.Body = http.MaxBytesReader(w, r.Body, 256)
	var request struct {
		App string `json:"app"`
	}
	if err := json.NewDecoder(r.Body).Decode(&request); err != nil || !Supported(request.App) {
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(map[string]string{"error": "unknown harness"})
		return
	}
	key, err := LoadSigner(os.Getenv("HARNESS_GRANT_SIGNER_FILE"))
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		json.NewEncoder(w).Encode(map[string]string{"error": "harness sessions are unavailable"})
		return
	}
	grant, err := issue(key, request.App, time.Now())
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		json.NewEncoder(w).Encode(map[string]string{"error": "harness sessions are unavailable"})
		return
	}
	json.NewEncoder(w).Encode(map[string]string{"grant": grant})
}
