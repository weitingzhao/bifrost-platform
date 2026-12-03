package webpush

import (
	"context"
	"crypto/ecdh"
	"crypto/rand"
	"encoding/base64"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
)

// 决定 2026-12-03 (notify channel): ntfy.sh was unreachable from home, and its
// app opens a browser instead of the home-screen Console; the Console now gets
// its own web push.

// subscription makes a browser-shaped subscription with real P-256 keys.
func subscription(t *testing.T, endpoint string) Subscription {
	t.Helper()
	k, err := ecdh.P256().GenerateKey(rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	auth := make([]byte, 16)
	_, _ = rand.Read(auth)
	var s Subscription
	s.Endpoint = endpoint
	s.Keys.P256dh = base64.RawURLEncoding.EncodeToString(k.PublicKey().Bytes())
	s.Keys.Auth = base64.RawURLEncoding.EncodeToString(auth)
	s.Label = "iPhone"
	return s
}

// pushService answers every push with code and keeps the requests.
type pushService struct {
	mu   sync.Mutex
	code int
	got  []*http.Request
}

// client sends every request to a local server whatever host it names.
func (f *pushService) client(t *testing.T) *http.Client {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		f.got = append(f.got, r)
		code := f.code
		f.mu.Unlock()
		w.WriteHeader(code)
	}))
	t.Cleanup(srv.Close)
	target, _ := url.Parse(srv.URL)
	return &http.Client{Transport: rewrite{target}}
}

type rewrite struct{ to *url.URL }

func (rw rewrite) RoundTrip(r *http.Request) (*http.Response, error) {
	r2 := r.Clone(r.Context())
	r2.URL.Scheme, r2.URL.Host = rw.to.Scheme, rw.to.Host
	return http.DefaultTransport.RoundTrip(r2)
}

func TestOpenMakesAPrivateKeyPairOnceAndKeepsIt(t *testing.T) {
	path := filepath.Join(t.TempDir(), "cfg", "webpush.json")
	p, err := Open(path, "https://ops.bifrost.lan")
	if err != nil {
		t.Fatal(err)
	}
	fi, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	if fi.Mode().Perm() != 0o600 {
		t.Fatalf("mode %v, want 0600: the private key is in it", fi.Mode().Perm())
	}
	again, err := Open(path, "https://ops.bifrost.lan")
	if err != nil {
		t.Fatal(err)
	}
	if p.PublicKey() == "" || again.PublicKey() != p.PublicKey() {
		t.Fatal("reopening made a new key pair: every device would have to subscribe again")
	}
}

func TestOnlyKnownPushServicesCanBeSubscribed(t *testing.T) {
	p, err := Open(filepath.Join(t.TempDir(), "w.json"), "https://ops.bifrost.lan")
	if err != nil {
		t.Fatal(err)
	}
	for _, bad := range []string{
		"http://web.push.apple.com/x",
		"https://192.168.10.73:6443/api",
		"https://web.push.apple.com.evil.example/x",
		"https://user@web.push.apple.com/x",
	} {
		if _, err := p.Add(subscription(t, bad)); err == nil {
			t.Errorf("%s was accepted: the relay would POST to it", bad)
		}
	}
	for _, good := range []string{"https://web.push.apple.com/QK", "https://fcm.googleapis.com/fcm/send/x", "https://updates.push.services.mozilla.com/wpush/v2/x"} {
		if _, err := p.Add(subscription(t, good)); err != nil {
			t.Errorf("%s refused: %v", good, err)
		}
	}
	if p.Count() != 3 {
		t.Fatalf("count %d", p.Count())
	}
}

func TestSendSignsEncryptsAndDropsGoneDevices(t *testing.T) {
	p, err := Open(filepath.Join(t.TempDir(), "w.json"), "https://ops.bifrost.lan")
	if err != nil {
		t.Fatal(err)
	}
	svc := &pushService{code: http.StatusCreated}
	p.UseClient(svc.client(t))
	if _, err := p.Send(context.Background(), Notification{Title: "x", Body: "y"}); err != ErrNoDevices {
		t.Fatalf("no devices: %v", err)
	}
	if _, err := p.Add(subscription(t, "https://web.push.apple.com/one")); err != nil {
		t.Fatal(err)
	}
	n, err := p.Send(context.Background(), Notification{Title: "Card 870", Body: "apply_manifest", URL: "/#trace?id=870", Urgent: true})
	if err != nil || n != 1 {
		t.Fatalf("send: %d %v", n, err)
	}
	r := svc.got[0]
	if !strings.HasPrefix(r.Header.Get("Authorization"), "vapid t=") || r.Header.Get("Content-Encoding") != "aes128gcm" || r.Header.Get("Urgency") != "high" {
		t.Fatalf("push headers %v", r.Header)
	}
	if d := p.Devices(); len(d) != 1 || d[0].LastOK.IsZero() || d[0].Service != "web.push.apple.com" {
		t.Fatalf("devices %+v", d)
	}
	svc.mu.Lock()
	svc.code = http.StatusGone
	svc.mu.Unlock()
	if _, err := p.Send(context.Background(), Notification{Title: "x", Body: "y"}); err == nil {
		t.Fatal("a gone device counted as delivered")
	}
	if p.Count() != 0 {
		t.Fatal("a device the push service called gone was kept")
	}
}

func TestConsolePathStaysOnTheConsoleOrigin(t *testing.T) {
	for in, want := range map[string]string{
		"http://ops.bifrost.lan/#trace?id=870": "/#trace?id=870",
		"http://ops.bifrost.lan/#trace":        "/#trace",
		"":                                     "/",
		"https://ops.bifrost.lan/x?y=1":        "/x?y=1",
	} {
		if got := ConsolePath(in); got != want {
			t.Errorf("ConsolePath(%q) = %q, want %q", in, got, want)
		}
	}
}
