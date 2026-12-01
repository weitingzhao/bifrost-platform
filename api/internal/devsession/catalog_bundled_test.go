package devsession

import (
	"os"
	"path/filepath"
	"testing"
)

// 决定 2026-12-01：platform 配置只留一份。When the ConfigMap no longer carries
// the sessions catalog, STG and PROD read the image's copy; while it does, the
// mounted catalog wins.

const bundledCatalogYAML = `
version: "1"
envs:
  stg:
    - name: platform
      label: Platform API
      group: platform
      namespace: bifrost-platform-stg
`

func TestLoadSessionsCatalog_FallsBackToBundled(t *testing.T) {
	bundled := t.TempDir()
	if err := os.WriteFile(filepath.Join(bundled, sessionsCatalogFile), []byte(bundledCatalogYAML), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", bundled)
	cat, err := LoadSessionsCatalog(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	if got := cat.Lookup("stg", "platform"); got == nil {
		t.Fatalf("bundled catalog not read: %+v", cat.Envs)
	}
}

// Positive control for the test above: a mounted catalog (here, empty for stg)
// is read even though the bundled one has an entry.
func TestLoadSessionsCatalog_MountWinsOverBundled(t *testing.T) {
	mount, bundled := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(bundled, sessionsCatalogFile), []byte(bundledCatalogYAML), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(mount, sessionsCatalogFile), []byte("version: \"1\"\nenvs: {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PLATFORM_BUNDLED_CONFIG_DIR", bundled)
	cat, err := LoadSessionsCatalog(mount)
	if err != nil {
		t.Fatal(err)
	}
	if got := cat.Lookup("stg", "platform"); got != nil {
		t.Fatalf("mounted catalog must win, got bundled entry %+v", got)
	}
}
