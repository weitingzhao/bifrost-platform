package patrol

import (
	"os"
	"path/filepath"
	"strings"
	"sync"

	"gopkg.in/yaml.v3"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// ownNamespaceFile is where a pod reads its own namespace.
var ownNamespaceFile = "/var/run/secrets/kubernetes.io/serviceaccount/namespace"

var (
	tradeNSMu sync.RWMutex
	tradeNS   = map[string]string{}
)

// SetTradeNamespaces records each environment's Trade namespace (environment
// id to namespace). Entries without a namespace are left out.
func SetTradeNamespaces(envs []config.Environment) {
	m := map[string]string{}
	for _, e := range envs {
		if ns := strings.TrimSpace(e.Namespace); ns != "" {
			m[strings.TrimSpace(e.ID)] = ns
		}
	}
	tradeNSMu.Lock()
	tradeNS = m
	tradeNSMu.Unlock()
}

// loadTradeNamespaces reads environments.yaml in configDir. A missing or
// unreadable file leaves the namespaces empty: the Trade fixes then refuse
// instead of guessing a namespace.
func loadTradeNamespaces(configDir string) {
	if strings.TrimSpace(configDir) == "" {
		return
	}
	raw, err := os.ReadFile(filepath.Join(configDir, "environments.yaml"))
	if err != nil {
		return
	}
	var f config.File
	if yaml.Unmarshal(raw, &f) != nil {
		return
	}
	SetTradeNamespaces(f.Environments)
}
