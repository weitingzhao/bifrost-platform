package releases

import (
	"os"
	"path/filepath"
	"testing"
)

// Walls review [50] (2026-12-03): release-rules.yaml and running-images.yaml
// move into the platform image like topology.yaml (决定 2026-12-01). While the
// ConfigMap still mounts them the mount wins; once infra drops its copy the
// image's copy is read.

func TestLoadRulesFallsBackToBundled(t *testing.T) {
	bundled := writeRules(t, rulesYAML)
	t.Setenv("PLATFORM_RELEASE_RULES", "")
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", bundled)
	r, path, err := LoadRules(t.TempDir())
	if err != nil || len(r.Rules) == 0 || path != filepath.Join(bundled, rulesFile) {
		t.Fatalf("rules %+v from %q: %v", r, path, err)
	}
}

// Positive control: a mounted file still wins over the image's copy.
func TestLoadRulesMountWinsOverBundled(t *testing.T) {
	mount := writeRules(t, rulesYAML)
	t.Setenv("PLATFORM_RELEASE_RULES", "")
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", writeRules(t, "rules: []\n"))
	if r, path, err := LoadRules(mount); err != nil || len(r.Rules) == 0 || path != filepath.Join(mount, rulesFile) {
		t.Fatalf("rules %+v from %q: %v", r, path, err)
	}
}

func TestLoadImageFileFallsBackToBundled(t *testing.T) {
	bundled := t.TempDir()
	if err := os.WriteFile(filepath.Join(bundled, "running-images.yaml"), []byte("lanes: []\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", bundled)
	if _, err := loadImageFile(t.TempDir()); err != nil {
		t.Fatalf("the image's running-images.yaml was not read: %v", err)
	}
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", "")
	if _, err := loadImageFile(t.TempDir()); err == nil {
		t.Fatal("positive control: with neither copy the read must fail")
	}
}
