// Package hostupdate is the operator plane updating itself: it polls the
// platform for the version its host should run (GET /api/v1/hosts/{host}/desired,
// bus/hostdeploy), fetches that build from the registry, checks it against the
// digest the approved card named and the build signature, swaps the binary and
// exits so launchd starts the new one.
//
// Nothing reaches into the host from outside; the host pulls. A build is
// installed only when all of these hold: the platform names it, the registry
// layer has the named digest, the downloaded bytes hash to it, and the
// signature over "operator-plane <version> <digest>" verifies with the public
// key pinned on the host. Without a pinned key the updater does not start.
//
// The swap keeps the running binary as <binary>.prev and writes
// <binary>.pending. The launchd job's prelude counts launches while .pending
// exists and puts .prev back after three, writing <binary>.reverted; the new
// binary removes .pending once it is up (Boot). A version that was rolled back
// is not tried again until another version is desired.
package hostupdate

import (
	"context"
	"crypto/ed25519"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Component is what this updater installs.
const Component = "operator-plane"

// SignatureAnnotation is the manifest annotation that carries the build's
// base64 ed25519 signature.
const SignatureAnnotation = "org.bifrost.signature"

// ExitForRestart is the exit code that asks launchd for the new binary
// (KeepAlive restarts on any unsuccessful exit).
const ExitForRestart = 75

// maxBinary bounds a download.
const maxBinary = 256 << 20

// Config is where the updater reads and what it trusts.
type Config struct {
	Host      string // host id the platform knows (primary, standby)
	Platform  string // platform base URL
	Token     string // viewer token for the platform
	Registry  string // registry base URL
	Repo      string // registry repository
	PublicKey ed25519.PublicKey
	Binary    string // the running executable
	Current   string // the running version
	Interval  time.Duration
}

// ConfigFromEnv reads HOST_UPDATE_* and PLATFORM_VIEWER_TOKEN. It returns
// false with the reason when the updater must not run.
func ConfigFromEnv(current string) (Config, bool, string) {
	c := Config{
		Host:     strings.TrimSpace(os.Getenv("HOST_UPDATE_HOST")),
		Platform: strings.TrimRight(envOr("HOST_UPDATE_PLATFORM", "http://192.168.10.100:30876"), "/"),
		Token:    strings.TrimSpace(os.Getenv("PLATFORM_VIEWER_TOKEN")),
		Registry: strings.TrimRight(envOr("HOST_UPDATE_REGISTRY", "http://192.168.10.73:30500"), "/"),
		Repo:     envOr("HOST_UPDATE_REPO", "bifrost-operator-plane"),
		Current:  current,
		Interval: time.Minute,
	}
	if c.Host == "" {
		return c, false, "HOST_UPDATE_HOST is not set"
	}
	if c.Token == "" {
		return c, false, "PLATFORM_VIEWER_TOKEN is not set"
	}
	keyFile := strings.TrimSpace(os.Getenv("HOST_UPDATE_PUBKEY"))
	if keyFile == "" {
		return c, false, "HOST_UPDATE_PUBKEY (the pinned build key) is not set"
	}
	raw, err := os.ReadFile(keyFile)
	if err != nil {
		return c, false, "pinned build key: " + err.Error()
	}
	key, err := base64.StdEncoding.DecodeString(strings.TrimSpace(string(raw)))
	if err != nil || len(key) != ed25519.PublicKeySize {
		return c, false, "pinned build key is not a base64 ed25519 public key"
	}
	c.PublicKey = key
	exe, err := os.Executable()
	if err != nil {
		return c, false, "own executable: " + err.Error()
	}
	c.Binary = exe
	return c, true, ""
}

func envOr(k, def string) string {
	if v := strings.TrimSpace(os.Getenv(k)); v != "" {
		return v
	}
	return def
}

// Status is what /health shows of the updater.
type Status struct {
	State   string `json:"state"`            // off, idle, installing, failed
	Target  string `json:"target,omitempty"` // the desired version being acted on
	Result  string `json:"result,omitempty"` // applied, rolled_back, refused
	Error   string `json:"error,omitempty"`
	Checked string `json:"checked,omitempty"`
	At      string `json:"at,omitempty"` // when Result was reached
}

// Updater polls and installs.
type Updater struct {
	cfg    Config
	client *http.Client
	// sign re-signs a downloaded binary for this host; exit ends the process.
	sign func(path string) error
	exit func(code int)
	now  func() time.Time

	mu     sync.Mutex
	status Status
	misses int // platform reads failed in a row
}

// New is an updater for cfg.
func New(cfg Config) *Updater {
	return &Updater{
		cfg:    cfg,
		client: &http.Client{Timeout: 2 * time.Minute},
		sign:   codesign,
		exit:   os.Exit,
		now:    time.Now,
		status: Status{State: "idle"},
	}
}

// Off is the status of an updater that does not run, and why.
func Off(reason string) Status { return Status{State: "off", Error: reason} }

// Status is the updater's current status.
func (u *Updater) Status() Status {
	u.mu.Lock()
	defer u.mu.Unlock()
	return u.status
}

func (u *Updater) set(f func(*Status)) {
	u.mu.Lock()
	defer u.mu.Unlock()
	f(&u.status)
}

func (u *Updater) stamp() string { return u.now().UTC().Format(time.RFC3339) }

// Boot reads the previous swap: a .pending for this version is an update
// still settling (Start confirms it once the process has stayed up for
// SettleAfter); a .reverted names a version that failed and was put back.
func (u *Updater) Boot() {
	if v, err := os.ReadFile(u.cfg.Binary + ".pending"); err == nil && strings.TrimSpace(string(v)) == u.cfg.Current {
		u.set(func(s *Status) { *s = Status{State: "settling", Target: u.cfg.Current} })
	}
	if v, err := os.ReadFile(u.cfg.Binary + ".reverted"); err == nil {
		bad := strings.TrimSpace(string(v))
		u.set(func(s *Status) { *s = Status{State: "idle", Target: bad, Result: "rolled_back", At: u.stamp()} })
	}
}

// SettleAfter is how long a new version stays up before its update counts
// as applied; until then a crash loop is put back by the launchd prelude.
var SettleAfter = time.Minute

// settle confirms a settling update: .pending goes, so the prelude stops
// counting launches.
func (u *Updater) settle() {
	if u.Status().State != "settling" {
		return
	}
	_ = os.Remove(u.cfg.Binary + ".pending")
	_ = os.Remove(u.cfg.Binary + ".pending.count")
	u.set(func(s *Status) { *s = Status{State: "idle", Target: u.cfg.Current, Result: "applied", At: u.stamp()} })
}

// Start runs the poll loop until ctx ends.
func (u *Updater) Start(ctx context.Context) {
	go func() {
		defer safego.Recover("hostupdate")
		if u.Status().State == "settling" {
			select {
			case <-ctx.Done():
				return
			case <-time.After(SettleAfter):
			}
			u.settle()
		}
		t := time.NewTicker(u.cfg.Interval)
		defer t.Stop()
		for {
			if err := u.Check(ctx); err != nil {
				u.set(func(s *Status) { s.State, s.Error = "failed", err.Error() })
			}
			select {
			case <-ctx.Done():
				return
			case <-t.C:
			}
		}
	}()
}

// missesBeforeFailed is how many platform reads in a row may fail before
// /health says failed. A Mini's first read after a restart has failed with
// "no route to host" and the next one a minute later answered (.50,
// 2026-12-06 00:04Z and 00:13Z); one miss is not a failure worth showing.
const missesBeforeFailed = 3

// errPlatform marks a failed read of the desired version, which is retried
// on the next tick; any other error (a refused build) is shown at once.
var errPlatform = errors.New("platform")

// note records how a Check ended.
func (u *Updater) note(err error) {
	u.mu.Lock()
	defer u.mu.Unlock()
	if err == nil {
		u.misses = 0
		return
	}
	if errors.Is(err, errPlatform) {
		u.misses++
		if u.misses < missesBeforeFailed {
			u.status.Error = err.Error() + " (retrying)"
			return
		}
	}
	u.status.State, u.status.Error = "failed", err.Error()
}

type desired struct {
	Version string `json:"version"`
	Digest  string `json:"digest"`
}

func (u *Updater) desired(ctx context.Context) (*desired, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.cfg.Platform+"/api/v1/hosts/"+u.cfg.Host+"/desired", nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("Authorization", "Bearer "+u.cfg.Token)
	resp, err := u.client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("%w: %w", errPlatform, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%w answered %d for the desired version", errPlatform, resp.StatusCode)
	}
	var body struct {
		Components map[string]struct {
			Desired *desired `json:"desired"`
		} `json:"components"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("desired version: %w", err)
	}
	return body.Components[Component].Desired, nil
}

// Check reads the desired version once and installs it when it differs from
// the running one. An install ends the process (exit ExitForRestart).
func (u *Updater) Check(ctx context.Context) error {
	d, err := u.desired(ctx)
	if err != nil {
		return err
	}
	u.set(func(s *Status) { s.Checked = u.stamp() })
	if u.Status().State == "settling" {
		return nil
	}
	if d == nil || d.Version == u.cfg.Current {
		u.set(func(s *Status) {
			if s.State != "off" {
				s.State, s.Error = "idle", ""
			}
		})
		return nil
	}
	if prev := u.Status(); prev.Result == "rolled_back" && prev.Target == d.Version {
		u.set(func(s *Status) {
			s.State, s.Error = "idle", "desired "+d.Version+" was rolled back on this host; waiting for another version"
		})
		return nil
	}
	u.set(func(s *Status) { s.State, s.Target, s.Error = "installing", d.Version, "" })
	if err := u.install(ctx, *d); err != nil {
		u.set(func(s *Status) { s.Result, s.At = "refused", u.stamp() })
		return err
	}
	u.exit(ExitForRestart)
	return nil
}

// SignedMessage is what a build's signature covers.
func SignedMessage(version, digest string) []byte {
	return []byte(Component + " " + version + " " + digest)
}

type manifest struct {
	Layers []struct {
		Digest string `json:"digest"`
		Size   int64  `json:"size"`
	} `json:"layers"`
	Annotations map[string]string `json:"annotations"`
}

func (u *Updater) get(ctx context.Context, url, accept string) (*http.Response, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	if accept != "" {
		req.Header.Set("Accept", accept)
	}
	resp, err := u.client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != http.StatusOK {
		resp.Body.Close()
		return nil, fmt.Errorf("registry answered %d for %s", resp.StatusCode, url)
	}
	return resp, nil
}

func (u *Updater) install(ctx context.Context, d desired) error {
	resp, err := u.get(ctx, u.cfg.Registry+"/v2/"+u.cfg.Repo+"/manifests/"+d.Version, "application/vnd.oci.image.manifest.v1+json")
	if err != nil {
		return err
	}
	var m manifest
	err = json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&m)
	resp.Body.Close()
	if err != nil {
		return fmt.Errorf("manifest: %w", err)
	}
	if len(m.Layers) != 1 || m.Layers[0].Digest != d.Digest {
		return errors.New("the registry's build is not the digest the platform named")
	}
	sig, err := base64.StdEncoding.DecodeString(m.Annotations[SignatureAnnotation])
	if err != nil || !ed25519.Verify(u.cfg.PublicKey, SignedMessage(d.Version, d.Digest), sig) {
		return errors.New("the build's signature does not verify with the pinned key")
	}
	blob, err := u.get(ctx, u.cfg.Registry+"/v2/"+u.cfg.Repo+"/blobs/"+d.Digest, "")
	if err != nil {
		return err
	}
	defer blob.Body.Close()
	next := u.cfg.Binary + ".new"
	f, err := os.OpenFile(next, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	h := sha256.New()
	n, err := io.Copy(io.MultiWriter(f, h), io.LimitReader(blob.Body, maxBinary+1))
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		_ = os.Remove(next)
		return fmt.Errorf("download: %w", err)
	}
	if n > maxBinary || "sha256:"+hex.EncodeToString(h.Sum(nil)) != d.Digest {
		_ = os.Remove(next)
		return errors.New("the downloaded bytes do not hash to the named digest")
	}
	if err := u.sign(next); err != nil {
		_ = os.Remove(next)
		return fmt.Errorf("codesign: %w", err)
	}
	return swap(u.cfg.Binary, next, d.Version)
}

// swap keeps the running binary as .prev, puts next in its place and marks
// the version pending. The launchd prelude reverts it if it does not come up.
func swap(binary, next, version string) error {
	if err := os.WriteFile(binary+".pending", []byte(version+"\n"), 0o644); err != nil {
		return err
	}
	_ = os.Remove(binary + ".pending.count")
	_ = os.Remove(binary + ".reverted")
	if err := copyFile(binary, binary+".prev"); err != nil {
		_ = os.Remove(binary + ".pending")
		return err
	}
	// Rename replaces the path; the running process keeps its own inode.
	if err := os.Rename(next, binary); err != nil {
		_ = os.Remove(binary + ".pending")
		return err
	}
	return nil
}

func copyFile(from, to string) error {
	in, err := os.Open(from)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(to+".tmp", os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	if err := out.Close(); err != nil {
		return err
	}
	return os.Rename(to+".tmp", to)
}

// codesign gives the binary the identity macOS keys local-network access on.
func codesign(path string) error {
	out, err := exec.Command("codesign", "--force", "--sign", "-", "--identifier", "com.bifrost.operator-plane", path).CombinedOutput()
	if err != nil {
		return fmt.Errorf("%v: %s", err, strings.TrimSpace(string(out)))
	}
	return nil
}
