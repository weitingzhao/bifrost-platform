package computenodes

import (
	"context"
	"errors"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

// Tests for restart_k3s_service (question:296, 6-compute/I52). They change
// the process-wide K3S_RESTART_SSH_DIR and restart mutex, so none is parallel.

func withK3sCredential(t *testing.T) {
	t.Helper()
	dir := t.TempDir()
	for _, f := range []string{"id_ed25519", "known_hosts"} {
		if err := os.WriteFile(filepath.Join(dir, f), []byte("x"), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv(k3sRestartDirEnv, dir)
}

func fastRestarter(runs LandDeliverRuns, remote func(context.Context, netip.Addr, string) (string, error)) k3sRestarter {
	return k3sRestarter{
		runs:      runs,
		remote:    remote,
		readyz:    func(context.Context) error { return nil },
		runWait:   50 * time.Millisecond,
		runPoll:   5 * time.Millisecond,
		verify:    50 * time.Millisecond,
		checkPoll: 5 * time.Millisecond,
	}
}

func noRuns(context.Context) ([]string, error) { return nil, nil }

func okRemote(_ context.Context, _ netip.Addr, verb string) (string, error) {
	return map[string]string{"restart": "restarted\n", "status": "active\n"}[verb], nil
}

var nodeAddr = netip.MustParseAddr("192.0.2.10")

func TestCheckK3sAckWhitelist(t *testing.T) {
	cases := []struct {
		verb, out string
		ok        bool
	}{
		{"restart", "restarted\n", true},
		{"status", " active ", true},
		{"status", "inactive", false},
		{"status", "activating", false},
		{"restart", "", false},
		{"restart", "restarted\nextra", false},
		{"poweroff", "restarted", false},
		{"", "active", false},
	}
	for _, c := range cases {
		if err := checkK3sAck(c.verb, c.out); (err == nil) != c.ok {
			t.Errorf("checkK3sAck(%q, %q) = %v, want ok=%v", c.verb, c.out, err, c.ok)
		}
	}
	if _, err := k3sRemoteCommand(context.Background(), nodeAddr, "reboot"); err == nil || !strings.Contains(err.Error(), "outside") {
		t.Fatalf("a verb outside restart/status must be refused before SSH, got %v", err)
	}
}

func TestK3sRestartNotConfigured(t *testing.T) {
	t.Setenv(k3sRestartDirEnv, "")
	called := false
	r := fastRestarter(noRuns, func(context.Context, netip.Addr, string) (string, error) {
		called = true
		return "", nil
	})
	_, err := r.restart(context.Background(), "n1", nodeAddr, false)
	if err == nil || !strings.Contains(err.Error(), "not configured") {
		t.Fatalf("want not configured, got %v", err)
	}
	t.Setenv(k3sRestartDirEnv, t.TempDir())
	if _, err := r.restart(context.Background(), "n1", nodeAddr, false); err == nil || !strings.Contains(err.Error(), "not configured") {
		t.Fatalf("an empty dir must read as not configured, got %v", err)
	}
	if called {
		t.Fatal("no SSH may run without the credential")
	}
}

func TestK3sRestartOneAtATime(t *testing.T) {
	withK3sCredential(t)
	release := make(chan struct{})
	entered := make(chan struct{})
	first := fastRestarter(func(context.Context) ([]string, error) {
		close(entered)
		<-release
		return nil, nil
	}, okRemote)
	done := make(chan error, 1)
	go func() {
		_, err := first.restart(context.Background(), "n1", nodeAddr, false)
		done <- err
	}()
	<-entered
	var restarted atomic.Bool
	second := fastRestarter(noRuns, func(ctx context.Context, a netip.Addr, v string) (string, error) {
		restarted.Store(true)
		return okRemote(ctx, a, v)
	})
	_, err := second.restart(context.Background(), "n2", nodeAddr, false)
	if err == nil || !strings.Contains(err.Error(), "in flight") {
		t.Fatalf("want in-flight refusal, got %v", err)
	}
	if restarted.Load() {
		t.Fatal("the refused restart reached the node")
	}
	close(release)
	if err := <-done; err != nil {
		t.Fatalf("first restart: %v", err)
	}
	if _, err := second.restart(context.Background(), "n2", nodeAddr, false); err != nil {
		t.Fatalf("after the first finished, a restart must run: %v", err)
	}
}

func TestK3sRestartWaitsForLandDeliver(t *testing.T) {
	withK3sCredential(t)
	var calls atomic.Int32
	var verbs []string
	remote := func(ctx context.Context, a netip.Addr, v string) (string, error) {
		verbs = append(verbs, v)
		if calls.Load() < 3 {
			t.Errorf("%s ran while land/deliver runs were in flight", v)
		}
		return okRemote(ctx, a, v)
	}
	r := fastRestarter(func(context.Context) ([]string, error) {
		if calls.Add(1) < 3 {
			return []string{"land-x (bifrost-land)"}, nil
		}
		return nil, nil
	}, remote)
	r.runWait = time.Second
	resp, err := r.restart(context.Background(), "n1", nodeAddr, false)
	if err != nil || !resp.OK || !resp.Changed {
		t.Fatalf("restart after the runs finished: %+v %v", resp, err)
	}
	if strings.Join(verbs, ",") != "restart,status" {
		t.Fatalf("verbs = %v", verbs)
	}
}

func TestK3sRestartWaitTimesOut(t *testing.T) {
	withK3sCredential(t)
	r := fastRestarter(func(context.Context) ([]string, error) {
		return []string{"deliver-y (bifrost-deliver-platform)"}, nil
	}, func(context.Context, netip.Addr, string) (string, error) {
		t.Error("restart ran past the wait")
		return "", nil
	})
	_, err := r.restart(context.Background(), "n1", nodeAddr, false)
	if err == nil || !strings.Contains(err.Error(), "not restarted") || !strings.Contains(err.Error(), "deliver-y") {
		t.Fatalf("want timeout naming the run, got %v", err)
	}
	r.runs = nil
	if _, err := r.restart(context.Background(), "n1", nodeAddr, false); err == nil || !strings.Contains(err.Error(), "not wired") {
		t.Fatalf("an unbound reader must refuse, got %v", err)
	}
	r.runs = func(context.Context) ([]string, error) { return nil, errors.New("list failed") }
	if _, err := r.restart(context.Background(), "n1", nodeAddr, false); err == nil || !strings.Contains(err.Error(), "list failed") {
		t.Fatalf("a failed read must refuse, got %v", err)
	}
}

func TestK3sRestartVerifies(t *testing.T) {
	withK3sCredential(t)
	// Control plane: service active, /readyz ok on the second try.
	var readyCalls atomic.Int32
	r := fastRestarter(noRuns, okRemote)
	r.readyz = func(context.Context) error {
		if readyCalls.Add(1) < 2 {
			return errors.New("connection refused")
		}
		return nil
	}
	if resp, err := r.restart(context.Background(), "cp", nodeAddr, true); err != nil || !strings.Contains(resp.Message, "readyz") {
		t.Fatalf("control plane: %+v %v", resp, err)
	}
	// Control plane: /readyz never ok.
	r.readyz = func(context.Context) error { return errors.New("down") }
	if _, err := r.restart(context.Background(), "cp", nodeAddr, true); err == nil || !strings.Contains(err.Error(), "readyz") {
		t.Fatalf("want readyz failure, got %v", err)
	}
	// Worker: readyz is not consulted; service never active fails.
	r.remote = func(_ context.Context, _ netip.Addr, v string) (string, error) {
		if v == "restart" {
			return "restarted", nil
		}
		return "activating", nil
	}
	if _, err := r.restart(context.Background(), "w", nodeAddr, false); err == nil || !strings.Contains(err.Error(), "not verified") {
		t.Fatalf("want not verified, got %v", err)
	}
	// A wrong restart acknowledgment stops before verification.
	r.remote = func(context.Context, netip.Addr, string) (string, error) { return "ok", nil }
	if _, err := r.restart(context.Background(), "w", nodeAddr, false); err == nil || !strings.Contains(err.Error(), "want \"restarted\"") {
		t.Fatalf("want ack failure, got %v", err)
	}
}
