package agentgovernance

import (
	"context"
	"os"
	"path/filepath"
	"testing"
)

// 决定 2026-12-01：platform 配置只留一份。trust-overrides.yaml and
// agent-tasks.yaml come from the image once infra drops its ConfigMap copy.
// While the mounted file exists it wins; trust overrides are read on every
// request, so the choice is made per read (a ConfigMap key can vanish from a
// running Pod's mount).

func writeOverrides(t *testing.T, path, skill string) {
	t.Helper()
	body := "overrides:\n  - skill_id: " + skill + "\n    level: L0\n"
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestTrustOverridesMountWinsThenFallsBackPerRead(t *testing.T) {
	mount := filepath.Join(t.TempDir(), "trust-overrides.yaml")
	bundled := filepath.Join(t.TempDir(), "trust-overrides.yaml")
	writeOverrides(t, mount, "from-mount")
	writeOverrides(t, bundled, "from-image")
	store := NewYAMLTrustOverrideStoreWithFallback(mount, bundled)

	got, err := store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got["from-mount"]; !ok || store.Location() != mount {
		t.Fatalf("mounted file must win: %v at %s", got, store.Location())
	}

	if err := os.Remove(mount); err != nil {
		t.Fatal(err)
	}
	got, err = store.List(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := got["from-image"]; !ok || store.Location() != bundled {
		t.Fatalf("after the mounted file vanished the image copy must be read: %v at %s", got, store.Location())
	}
}

// Positive control: without a fallback a missing file is still an error, as
// NewYAMLTrustOverrideStore has always answered.
func TestTrustOverridesEmptyFallbackKeepsError(t *testing.T) {
	missing := filepath.Join(t.TempDir(), "trust-overrides.yaml")
	store := NewYAMLTrustOverrideStoreWithFallback(missing, "")
	if _, err := store.List(context.Background()); err == nil {
		t.Fatal("expected an error for a missing file with no fallback")
	}
	if store.Location() != missing {
		t.Fatalf("Location = %q, want %q", store.Location(), missing)
	}
}

func TestAgentTasksFallBackToBundled(t *testing.T) {
	bundled := t.TempDir()
	body := "version: \"1\"\ntasks:\n  - id: only-in-image\n    scope: image-scope\n    label: Image\n    tier: manual\n    default_level: L1\n"
	if err := os.WriteFile(filepath.Join(bundled, "agent-tasks.yaml"), []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", bundled)
	// A working directory with no config/ near it, as a Pod whose mount lost the file.
	t.Chdir(t.TempDir())
	resetAgentTasks(t)

	if err := ensureAgentTasks(); err != nil {
		t.Fatalf("ensureAgentTasks: %v", err)
	}
	tasksMu.RLock()
	defer tasksMu.RUnlock()
	if len(tasksCached) != 1 || tasksCached[0].ID != "only-in-image" {
		t.Fatalf("bundled agent-tasks not read: %+v", tasksCached)
	}
}

// resetAgentTasks clears the package cache for one test and restores it after.
func resetAgentTasks(t *testing.T) {
	t.Helper()
	tasksMu.Lock()
	saved, savedLoaded := tasksCached, tasksLoaded
	tasksCached, tasksLoaded = nil, false
	tasksMu.Unlock()
	t.Cleanup(func() {
		tasksMu.Lock()
		tasksCached, tasksLoaded = saved, savedLoaded
		tasksMu.Unlock()
	})
}
