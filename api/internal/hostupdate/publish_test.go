package hostupdate

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

// memRegistry is the part of the OCI distribution API Publish and install use.
type memRegistry struct {
	mu    sync.Mutex
	blobs map[string][]byte
	mans  map[string][]byte
}

func (m *memRegistry) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	m.mu.Lock()
	defer m.mu.Unlock()
	p := strings.TrimPrefix(r.URL.Path, "/v2/bifrost-operator-plane")
	switch {
	case r.Method == http.MethodPost && p == "/blobs/uploads/":
		w.Header().Set("Location", "/v2/bifrost-operator-plane/blobs/uploads/u1?state=x")
		w.WriteHeader(http.StatusAccepted)
	case r.Method == http.MethodPut && strings.HasPrefix(p, "/blobs/uploads/"):
		b, _ := io.ReadAll(r.Body)
		sum := sha256.Sum256(b)
		if d := r.URL.Query().Get("digest"); d != "sha256:"+hex.EncodeToString(sum[:]) || r.URL.Query().Get("state") != "x" {
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		m.blobs[r.URL.Query().Get("digest")] = b
		w.WriteHeader(http.StatusCreated)
	case strings.HasPrefix(p, "/blobs/"):
		b, ok := m.blobs[strings.TrimPrefix(p, "/blobs/")]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		if r.Method == http.MethodGet {
			_, _ = w.Write(b)
		}
	case r.Method == http.MethodPut && strings.HasPrefix(p, "/manifests/"):
		b, _ := io.ReadAll(r.Body)
		m.mans[strings.TrimPrefix(p, "/manifests/")] = b
		w.WriteHeader(http.StatusCreated)
	case r.Method == http.MethodGet && strings.HasPrefix(p, "/manifests/"):
		b, ok := m.mans[strings.TrimPrefix(p, "/manifests/")]
		if !ok {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		_, _ = w.Write(b)
	default:
		w.WriteHeader(http.StatusNotFound)
	}
}

// What the pipeline publishes is what a host installs: the round trip the
// deploy rests on (Mac mini deploy from Console, 2026-12-03).
func TestPublishedBuildInstalls(t *testing.T) {
	reg := httptest.NewServer(&memRegistry{blobs: map[string][]byte{}, mans: map[string][]byte{}})
	defer reg.Close()
	pub, priv, _ := ed25519.GenerateKey(rand.Reader)
	build := []byte("darwin operator plane")
	got, err := Publish(context.Background(), reg.Client(), reg.URL, "bifrost-operator-plane", "4f0bf512b0aa", build, priv)
	if err != nil {
		t.Fatal(err)
	}
	sum := sha256.Sum256(build)
	if got.Digest != "sha256:"+hex.EncodeToString(sum[:]) || got.PublicKey != base64.StdEncoding.EncodeToString(pub) {
		t.Fatalf("published %+v", got)
	}
	platform := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode(map[string]any{"components": map[string]any{Component: map[string]any{"desired": got}}})
	}))
	defer platform.Close()
	bin := filepath.Join(t.TempDir(), "operator-plane")
	_ = os.WriteFile(bin, []byte("old"), 0o755)
	u := New(Config{Host: "primary", Platform: platform.URL, Token: "t", Registry: reg.URL, Repo: "bifrost-operator-plane", PublicKey: pub, Binary: bin, Current: "000000000000", Interval: time.Minute})
	exited := -1
	u.exit = func(c int) { exited = c }
	u.sign = func(string) error { return nil }
	if err := u.Check(context.Background()); err != nil || exited != ExitForRestart {
		t.Fatalf("err %v exit %d", err, exited)
	}
	if b, _ := os.ReadFile(bin); string(b) != string(build) {
		t.Fatal("the installed binary is not the published build")
	}
}

func TestSigningKeyForms(t *testing.T) {
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	for _, raw := range [][]byte{priv.Seed(), priv} {
		k, err := SigningKey([]byte(base64.StdEncoding.EncodeToString(raw) + "\n"))
		if err != nil || !k.Equal(priv) {
			t.Fatalf("len %d: %v", len(raw), err)
		}
	}
	if _, err := SigningKey([]byte("c2hvcnQ=")); err == nil {
		t.Fatal("a short key was accepted")
	}
}
