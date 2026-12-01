package config

import (
	"os"
	"path/filepath"
	"strings"
)

// bundledConfigDirEnv names the directory where the platform image keeps its
// own copy of the repository's config/ files. The deployment mounts its
// ConfigMap over the whole config directory, so the image copy has to live
// somewhere else. Unset (a local run, an image without the copy) means there
// is no bundled copy and every reader behaves as before.
const bundledConfigDirEnv = "PLATFORM_BUNDLED_CONFIG_DIR"

// BundledFile returns the image's copy of name, or "" when no bundled
// directory is set.
func BundledFile(name string) string {
	dir := strings.TrimSpace(os.Getenv(bundledConfigDirEnv))
	if dir == "" {
		return ""
	}
	return filepath.Join(dir, name)
}

// SharedConfigFile returns where to read name: <configDir>/<name> when it is
// there (the mounted file wins), else the image's copy when that is there,
// else <configDir>/<name> so the caller's error names the usual path. Only a
// mounted file that does not exist falls through; any other stat error keeps
// the mounted path and surfaces as it did.
func SharedConfigFile(configDir, name string) string {
	primary := filepath.Join(configDir, name)
	if _, err := os.Stat(primary); err == nil || !os.IsNotExist(err) {
		return primary
	}
	if bundled := BundledFile(name); bundled != "" {
		if _, err := os.Stat(bundled); err == nil {
			return bundled
		}
	}
	return primary
}
