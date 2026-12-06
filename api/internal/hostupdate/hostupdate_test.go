package hostupdate

import (
	"context"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// A fake platform and registry for one desired build (Mac mini deploy from
// Console, 2026-12-03): the plane installs only what the platform names, the
// registry holds under that digest, and the pinned key signed.
type world struct {
	t        *testing.T
	key      ed25519.PrivateKey
	binary   []byte
	digest   string
	version  string
	sigOver  []byte // what the signature covers; SignedMessage unless a test forges it
	platform *httptest.Server
	registry *httptest.Server
}

func newWorld(t *testing.T) *world {
	_, priv, _ := ed25519.GenerateKey(rand.Reader)
	w := &world{t: t, key: priv, binary: []byte("new operator plane"), version: "4f0bf512b0aa"}
	sum := sha256.Sum256(w.binary)
	w.digest = "sha256:" + hex.EncodeToString(sum[:])
	w.sigOver = SignedMessage(w.version, w.digest)
	w.platform = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer viewer" || r.URL.Path != "/api/v1/hosts/primary/desired" {
			rw.WriteHeader(http.StatusForbidden)
			return
		}
		_ = json.NewEncoder(rw).Encode(map[string]any{"components": map[string]any{Component: map[string]any{"desired": map[string]string{"version": w.version, "digest": w.digest}}}})
	}))
	w.registry = httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/bifrost-operator-plane/manifests/" + w.version:
			_ = json.NewEncoder(rw).Encode(map[string]any{
				"layers":      []map[string]any{{"digest": w.digest, "size": len(w.binary)}},
				"annotations": map[string]string{SignatureAnnotation: base64.StdEncoding.EncodeToString(ed25519.Sign(w.key, w.sigOver))},
			})
		case "/v2/bifrost-operator-plane/blobs/" + w.digest:
			_, _ = rw.Write(w.binary)
		default:
			rw.WriteHeader(http.StatusNotFound)
		}
	}))
	t.Cleanup(func() { w.platform.Close(); w.registry.Close() })
	return w
}

func (w *world) updater(current string) (*Updater, *int) {
	dir := w.t.TempDir()
	bin := filepath.Join(dir, "operator-plane")
	if err := os.WriteFile(bin, []byte("old operator plane"), 0o755); err != nil {
		w.t.Fatal(err)
	}
	u := New(Config{Host: "primary", Platform: w.platform.URL, Token: "viewer", Registry: w.registry.URL, Repo: "bifrost-operator-plane",
		PublicKey: w.key.Public().(ed25519.PublicKey), Binary: bin, Current: current, Interval: time.Minute})
	exited := -1
	u.exit = func(code int) { exited = code }
	u.sign = func(string) error { return nil }
	return u, &exited
}

func read(t *testing.T, p string) string {
	b, err := os.ReadFile(p)
	if err != nil {
		t.Fatalf("%s: %v", p, err)
	}
	return string(b)
}

func TestInstallsTheSignedDesiredBuildAndRestarts(t *testing.T) {
	w := newWorld(t)
	u, exited := w.updater("000000000000")
	if err := u.Check(context.Background()); err != nil {
		t.Fatal(err)
	}
	if *exited != ExitForRestart {
		t.Fatalf("exit %d, want %d", *exited, ExitForRestart)
	}
	bin := u.cfg.Binary
	if read(t, bin) != "new operator plane" || read(t, bin+".prev") != "old operator plane" || strings.TrimSpace(read(t, bin+".pending")) != w.version {
		t.Fatal("the swap did not keep .prev and mark .pending")
	}
	// The new binary comes up: Boot settles the swap.
	// It is settling until it has stayed up: .pending stays, so a crash
	// loop is still put back by the launchd prelude.
	u.cfg.Current = w.version
	u.Boot()
	if s := u.Status(); s.State != "settling" {
		t.Fatalf("after boot: %+v", s)
	}
	if _, err := os.Stat(bin + ".pending"); err != nil {
		t.Fatal(".pending went before the new version stayed up")
	}
	u.settle()
	if s := u.Status(); s.Result != "applied" || s.Target != w.version {
		t.Fatalf("after settling: %+v", s)
	}
	if _, err := os.Stat(bin + ".pending"); !os.IsNotExist(err) {
		t.Fatal(".pending outlived a settled update")
	}
}

func TestRunningTheDesiredVersionDoesNothing(t *testing.T) {
	w := newWorld(t)
	u, exited := w.updater(w.version)
	if err := u.Check(context.Background()); err != nil || *exited != -1 || u.Status().State != "idle" {
		t.Fatalf("err %v exit %d status %+v", err, *exited, u.Status())
	}
}

func TestRefusesABuildTheKeyDidNotSign(t *testing.T) {
	w := newWorld(t)
	w.sigOver = SignedMessage("ffffffffffff", w.digest) // signed for another version
	u, exited := w.updater("000000000000")
	err := u.Check(context.Background())
	if err == nil || !strings.Contains(err.Error(), "signature") || *exited != -1 {
		t.Fatalf("err %v exit %d", err, *exited)
	}
	if read(t, u.cfg.Binary) != "old operator plane" {
		t.Fatal("a refused build replaced the binary")
	}
}

func TestRefusesBytesThatDoNotHashToTheDigest(t *testing.T) {
	w := newWorld(t)
	u, exited := w.updater("000000000000")
	w.binary = []byte("tampered") // the registry serves other bytes under the digest
	err := u.Check(context.Background())
	if err == nil || !strings.Contains(err.Error(), "hash") || *exited != -1 {
		t.Fatalf("err %v exit %d", err, *exited)
	}
	if _, err := os.Stat(u.cfg.Binary + ".new"); !os.IsNotExist(err) {
		t.Fatal("the refused download was left behind")
	}
}

// A version the launchd prelude put back is not tried again until another
// version is desired.
func TestARolledBackVersionIsNotRetried(t *testing.T) {
	w := newWorld(t)
	u, exited := w.updater("000000000000")
	if err := os.WriteFile(u.cfg.Binary+".reverted", []byte(w.version+"\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	u.Boot()
	if err := u.Check(context.Background()); err != nil || *exited != -1 {
		t.Fatalf("err %v exit %d", err, *exited)
	}
	if s := u.Status(); s.Result != "rolled_back" || !strings.Contains(s.Error, "rolled back") {
		t.Fatalf("status %+v", s)
	}
}

func TestConfigNeedsAPinnedKey(t *testing.T) {
	t.Setenv("HOST_UPDATE_HOST", "primary")
	t.Setenv("PLATFORM_VIEWER_TOKEN", "viewer")
	t.Setenv("HOST_UPDATE_PUBKEY", "")
	if _, ok, why := ConfigFromEnv("x"); ok || !strings.Contains(why, "HOST_UPDATE_PUBKEY") {
		t.Fatalf("ran without a key: %s", why)
	}
	key := filepath.Join(t.TempDir(), "build.pub")
	_ = os.WriteFile(key, []byte("not a key"), 0o644)
	t.Setenv("HOST_UPDATE_PUBKEY", key)
	if _, ok, _ := ConfigFromEnv("x"); ok {
		t.Fatal("ran with a malformed key")
	}
	pub, _, _ := ed25519.GenerateKey(rand.Reader)
	_ = os.WriteFile(key, []byte(base64.StdEncoding.EncodeToString(pub)+"\n"), 0o644)
	if c, ok, why := ConfigFromEnv("x"); !ok || len(c.PublicKey) != ed25519.PublicKeySize {
		t.Fatalf("a good key: %s", why)
	}
}

// Origin: .50, 2026-12-06 00:13Z: the first read of the desired version after
// a restart failed with "no route to host" and the next one answered, but
// /health said failed meanwhile and was reported as a broken route. A missed
// platform read shows as failed only after missesBeforeFailed in a row.
func TestAMissedPlatformReadIsNotAFailureUntilItRepeats(t *testing.T) {
	u := New(Config{})
	miss := fmt.Errorf("%w: dial tcp: connect: no route to host", errPlatform)
	for i := 1; i < missesBeforeFailed; i++ {
		u.note(miss)
		if s := u.Status(); s.State != "idle" || !strings.Contains(s.Error, "retrying") {
			t.Fatalf("miss %d: %+v, want idle and retrying", i, s)
		}
	}
	u.note(nil)
	u.note(miss)
	if s := u.Status(); s.State != "idle" {
		t.Fatalf("an answered read must reset the count: %+v", s)
	}
	for i := 0; i < missesBeforeFailed; i++ {
		u.note(miss)
	}
	if s := u.Status(); s.State != "failed" {
		t.Fatalf("%d misses in a row: %+v, want failed", missesBeforeFailed, s)
	}
	// Positive control: a refused build is shown at once.
	v := New(Config{})
	v.note(errors.New("signature does not verify"))
	if s := v.Status(); s.State != "failed" {
		t.Fatalf("a refused build: %+v, want failed at once", s)
	}
}
