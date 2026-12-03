package alertrelay

import (
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/webpush"
)

// 决定 2026-12-03 (notify channel): the Console home-screen app gets web push;
// while ntfy.sh stays unreachable a page the phone received must not be
// counted failed and retried.

type redirect struct{ to *url.URL }

func (rd redirect) RoundTrip(r *http.Request) (*http.Response, error) {
	r2 := r.Clone(r.Context())
	r2.URL.Scheme, r2.URL.Host = rd.to.Scheme, rd.to.Host
	return http.DefaultTransport.RoundTrip(r2)
}

// withWebPush gives r a web push channel whose pushes land on a local server
// that answers 201, and returns the count of pushes it took.
func withWebPush(t *testing.T, r *Relay) *atomic.Int32 {
	t.Helper()
	p, err := webpush.Open(filepath.Join(t.TempDir(), "webpush.json"), "https://ops.bifrost.lan")
	if err != nil {
		t.Fatal(err)
	}
	var n atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		n.Add(1)
		w.WriteHeader(http.StatusCreated)
	}))
	t.Cleanup(srv.Close)
	to, _ := url.Parse(srv.URL)
	p.UseClient(&http.Client{Transport: redirect{to}})
	r.push = p
	return &n
}

func browserSubscription(t *testing.T) string {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	_, _ = rand.Read(auth)
	raw, _ := json.Marshal(map[string]any{
		"endpoint": "https://web.push.apple.com/QKtest",
		"keys": map[string]string{
			"p256dh": base64.RawURLEncoding.EncodeToString(k.PublicKey().Bytes()),
			"auth":   base64.RawURLEncoding.EncodeToString(auth),
		},
		"label": "iPhone",
	})
	return string(raw)
}

func call(h http.Handler, method, path, token, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	h.ServeHTTP(rec, req)
	return rec
}

func TestSubscribedDeviceGetsThePageWhileNtfyIsDown(t *testing.T) {
	r, f, h, _ := setup(t)
	pushes := withWebPush(t, r)
	if rec := call(h, http.MethodPost, "/alerts/webpush/subscriptions", "", browserSubscription(t)); rec.Code != http.StatusUnauthorized {
		t.Fatalf("subscribe without the token: %d", rec.Code)
	}
	if rec := call(h, http.MethodPost, "/alerts/webpush/subscriptions", "tok", browserSubscription(t)); rec.Code != http.StatusOK {
		t.Fatalf("subscribe: %d %s", rec.Code, rec.Body)
	}
	rec := call(h, http.MethodGet, "/alerts/webpush", "tok", "")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"public_key"`) || strings.Contains(rec.Body.String(), "QKtest") {
		t.Fatalf("status %d %s: want the key and no endpoint", rec.Code, rec.Body)
	}

	f.fail = true
	rec = call(h, http.MethodPost, "/alerts/notify", "tok", `{"title":"Card 871","message":"apply_manifest","priority":4}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("notify %d %s: the device got it, so it was sent", rec.Code, rec.Body)
	}
	var ans struct {
		Deliveries []Delivery `json:"deliveries"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &ans)
	if len(ans.Deliveries) != 2 || ans.Deliveries[0].Channel != "webpush" || ans.Deliveries[0].Result != DeliveryAccepted || ans.Deliveries[1].Result != DeliveryFailed {
		t.Fatalf("deliveries %+v", ans.Deliveries)
	}
	if code := post(h, "/alerts/alertmanager", "tok", twoAlerts); code != http.StatusOK {
		t.Fatalf("alerts %d", code)
	}
	if len(r.outbox) != 0 {
		t.Fatalf("queued %d for retry though the device took them", len(r.outbox))
	}
	if pushes.Load() != 3 {
		t.Fatalf("pushes %d, want 3 (one notice, two alerts)", pushes.Load())
	}
}
