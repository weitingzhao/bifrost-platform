package patrol

import (
	"os"
	"path/filepath"
	"testing"
)

// The autopilot tests restart Trade and platform workloads by namespace: read
// the repository's environments.yaml and give the process a pod namespace, as
// a running platform has both.
func TestMain(m *testing.M) {
	loadTradeNamespaces(filepath.Join("..", "..", "..", "config"))
	dir, err := os.MkdirTemp("", "patrol-ns")
	if err == nil {
		f := filepath.Join(dir, "namespace")
		if os.WriteFile(f, []byte("bifrost-platform-stg\n"), 0o600) == nil {
			ownNamespaceFile = f
		}
	}
	code := m.Run()
	if dir != "" {
		_ = os.RemoveAll(dir)
	}
	os.Exit(code)
}
