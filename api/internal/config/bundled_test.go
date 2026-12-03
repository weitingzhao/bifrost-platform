package config

import (
	"os"
	"path/filepath"
	"testing"
)

// 决定 2026-12-01：platform 配置只留一份。The image carries the repository's
// shared config files beside the ConfigMap mount; while the mount still has a
// file, the mount must win, so adding the image copy changes nothing until
// infra drops its copy.

func writeBundledTestFile(t *testing.T, path, body string) {
	t.Helper()
	if err := os.WriteFile(path, []byte(body), 0o644); err != nil {
		t.Fatal(err)
	}
}

func TestSharedConfigFileMountWinsOverBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	writeBundledTestFile(t, filepath.Join(mount, "x.yaml"), "mount")
	writeBundledTestFile(t, filepath.Join(bundled, "x.yaml"), "image")
	t.Setenv(bundledConfigDirEnv, bundled)
	if got, want := SharedConfigFile(mount, "x.yaml"), filepath.Join(mount, "x.yaml"); got != want {
		t.Fatalf("got %q, want the mounted %q", got, want)
	}
}

func TestSharedConfigFileFallsBackToBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	writeBundledTestFile(t, filepath.Join(bundled, "x.yaml"), "image")
	t.Setenv(bundledConfigDirEnv, bundled)
	if got, want := SharedConfigFile(mount, "x.yaml"), filepath.Join(bundled, "x.yaml"); got != want {
		t.Fatalf("got %q, want the bundled %q", got, want)
	}
}

// Positive control for the fallback above: without the variable nothing moves.
func TestSharedConfigFileUnsetKeepsMountPath(t *testing.T) {
	mount := t.TempDir()
	t.Setenv(bundledConfigDirEnv, "")
	if got, want := SharedConfigFile(mount, "x.yaml"), filepath.Join(mount, "x.yaml"); got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
	if BundledFile("x.yaml") != "" {
		t.Fatal("BundledFile must be empty when the variable is unset")
	}
}

func TestSharedConfigFileNeitherKeepsMountPath(t *testing.T) {
	mount := t.TempDir()
	t.Setenv(bundledConfigDirEnv, t.TempDir())
	if got, want := SharedConfigFile(mount, "x.yaml"), filepath.Join(mount, "x.yaml"); got != want {
		t.Fatalf("got %q, want %q so the error names the usual path", got, want)
	}
}

func TestLoadTopologyFallsBackToBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	path := filepath.Join(bundled, "topology.yaml")
	writeBundledTestFile(t, path, fixtureTopologyYAML)
	t.Setenv("PLATFORM_TOPOLOGY", "")
	t.Setenv(bundledConfigDirEnv, bundled)
	_, got, err := LoadTopology(mount)
	if err != nil {
		t.Fatalf("LoadTopology: %v", err)
	}
	if got != path {
		t.Fatalf("path = %q, want %q", got, path)
	}
}

func TestLoadTopologyMountWinsOverBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	path := filepath.Join(mount, "topology.yaml")
	writeBundledTestFile(t, path, fixtureTopologyYAML)
	writeBundledTestFile(t, filepath.Join(bundled, "topology.yaml"), "nodes: []\n")
	t.Setenv("PLATFORM_TOPOLOGY", "")
	t.Setenv(bundledConfigDirEnv, bundled)
	_, got, err := LoadTopology(mount)
	if err != nil {
		t.Fatalf("LoadTopology: %v", err)
	}
	if got != path {
		t.Fatalf("path = %q, want the mounted %q", got, path)
	}
}

// Walls review [50] (2026-12-03): the spine moves into the image too. The mount
// wins while it has the file; without it the image's copy is read. d10.yaml is
// read beside the returned OpsContextPath, which stays the mounted path, so the
// D10 switch is never taken from the image.
func TestOpsContextFileFallsBackToBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	writeBundledTestFile(t, filepath.Join(bundled, "ops-context.yaml"), "image")
	t.Setenv("PLATFORM_OPS_CONTEXT", "")
	t.Setenv(bundledConfigDirEnv, bundled)
	mounted := filepath.Join(mount, "ops-context.yaml")
	if got, want := opsContextFile(mounted), filepath.Join(bundled, "ops-context.yaml"); got != want {
		t.Fatalf("got %q, want the image's %q", got, want)
	}
	writeBundledTestFile(t, mounted, "mount")
	if got := opsContextFile(mounted); got != mounted {
		t.Fatalf("positive control: the mounted file must win, got %q", got)
	}
}

// PLATFORM_OPS_CONTEXT names the file outright; the image's copy is not read.
func TestOpsContextFileEnvWins(t *testing.T) {
	bundled := t.TempDir()
	writeBundledTestFile(t, filepath.Join(bundled, "ops-context.yaml"), "image")
	t.Setenv(bundledConfigDirEnv, bundled)
	set := filepath.Join(t.TempDir(), "ops-context.yaml")
	t.Setenv("PLATFORM_OPS_CONTEXT", set)
	if got := opsContextFile(set); got != set {
		t.Fatalf("got %q, want %q", got, set)
	}
}
