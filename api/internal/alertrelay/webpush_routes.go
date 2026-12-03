package alertrelay

import (
	"encoding/json"
	"io"
	"net/http"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/webpush"
)

// Console web push routes. The Console reaches them through platform-api's
// /api/v1/notify/webpush proxy, which adds the relay token.

func (r *Relay) pushOff(w http.ResponseWriter) bool {
	if r.push == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "web push is off on this relay"})
		return true
	}
	return false
}

// handleWebPush answers the public key a browser subscribes with and the
// subscribed devices (no endpoints or keys).
func (r *Relay) handleWebPush(w http.ResponseWriter, _ *http.Request) {
	if r.pushOff(w) {
		return
	}
	r.mu.Lock()
	sent, lastErr := r.pushSent, r.pushErr
	r.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{
		"public_key": r.push.PublicKey(),
		"devices":    r.push.Devices(),
		"sent":       sent,
		"last_error": lastErr,
	})
}

func (r *Relay) handleSubscribe(w http.ResponseWriter, req *http.Request) {
	if r.pushOff(w) {
		return
	}
	var s webpush.Subscription
	if err := json.NewDecoder(io.LimitReader(req.Body, 16<<10)).Decode(&s); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "subscription body: " + err.Error()})
		return
	}
	s.Label = strings.TrimSpace(s.Label)
	id, err := r.push.Add(s)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"id": id, "devices": r.push.Count()})
}

func (r *Relay) handleUnsubscribe(w http.ResponseWriter, req *http.Request) {
	if r.pushOff(w) {
		return
	}
	var body struct {
		Endpoint string `json:"endpoint"`
	}
	if err := json.NewDecoder(io.LimitReader(req.Body, 16<<10)).Decode(&body); err != nil || body.Endpoint == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "endpoint is required"})
		return
	}
	removed, err := r.push.Remove(body.Endpoint)
	if err != nil {
		writeJSON(w, http.StatusInternalServerError, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"removed": removed, "devices": r.push.Count()})
}

// handleWebPushTest sends one notification to every device, by web push only.
func (r *Relay) handleWebPushTest(w http.ResponseWriter, req *http.Request) {
	if r.pushOff(w) {
		return
	}
	n, err := r.push.Send(req.Context(), webpush.Notification{
		Title: "Bifrost Ops", Body: "Notifications are on. Tap to open the Console.", URL: "/", Tag: "webpush-test",
	})
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]any{"error": err.Error(), "accepted": n})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"accepted": n})
}
