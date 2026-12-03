package notice

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"strings"
)

// WebPushPaths are the relay routes the Console's web push proxy forwards,
// keyed by the platform route below /api/v1. The Console page is served over
// https from ops.bifrost.lan and cannot call the relay on .50 (http, another
// origin), so it subscribes through these.
var WebPushPaths = map[string]string{
	"GET /notify/webpush":                  "GET /webpush",
	"POST /notify/webpush/subscriptions":   "POST /webpush/subscriptions",
	"DELETE /notify/webpush/subscriptions": "DELETE /webpush/subscriptions",
	"POST /notify/webpush/test":            "POST /webpush/test",
}

// relayAlertsBase is APPROVAL_NOTIFY_URL without its last segment:
// http://192.168.10.50:8783/api/v1/alerts/notify → …/api/v1/alerts.
func relayAlertsBase() (string, string, bool) {
	endpoint := strings.TrimRight(strings.TrimSpace(os.Getenv("APPROVAL_NOTIFY_URL")), "/")
	token := strings.TrimSpace(os.Getenv("APPROVAL_NOTIFY_TOKEN"))
	i := strings.LastIndex(endpoint, "/")
	if endpoint == "" || token == "" || i < 0 {
		return "", "", false
	}
	return endpoint[:i], token, true
}

// WebPushProxy forwards one Console web push call to the relay with the
// relay token and copies the answer back. relayRoute is a WebPushPaths value.
func WebPushProxy(relayRoute string) http.HandlerFunc {
	method, path, _ := strings.Cut(relayRoute, " ")
	return func(w http.ResponseWriter, req *http.Request) {
		base, token, ok := relayAlertsBase()
		if !ok {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusServiceUnavailable)
			_, _ = io.WriteString(w, `{"error":"the alert relay is not configured (APPROVAL_NOTIFY_URL, APPROVAL_NOTIFY_TOKEN)"}`)
			return
		}
		body, _ := io.ReadAll(io.LimitReader(req.Body, 16<<10))
		status, out, err := relayCall(req.Context(), method, base+path, token, body)
		w.Header().Set("Content-Type", "application/json")
		if err != nil {
			w.WriteHeader(http.StatusBadGateway)
			_, _ = io.WriteString(w, `{"error":"alert relay not reached"}`)
			return
		}
		w.WriteHeader(status)
		_, _ = w.Write(out)
	}
}

func relayCall(ctx context.Context, method, url, token string, body []byte) (int, []byte, error) {
	var rd io.Reader
	if len(body) > 0 {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequestWithContext(ctx, method, url, rd)
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)
	resp, err := httpClient.Do(req)
	if err != nil {
		return 0, nil, err
	}
	defer func() { _ = resp.Body.Close() }()
	out, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<16))
	return resp.StatusCode, out, nil
}
