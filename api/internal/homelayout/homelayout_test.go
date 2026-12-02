package homelayout

import (
	"os"
	"path/filepath"
	"testing"

	"gopkg.in/yaml.v3"
)

// Origin: 2026-11-18: one owning domain per event type (bus/registry/ledger/types.yaml).
func TestTheEventTypeIsRegisteredUnderOwner(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "bus", "registry", "ledger", "types.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Types []struct{ Type, Domain string } `yaml:"types"`
	}
	if err = yaml.Unmarshal(raw, &doc); err != nil {
		t.Fatal(err)
	}
	for _, lt := range doc.Types {
		if lt.Type == EventType && lt.Domain == "approvals" {
			return
		}
	}
	t.Fatalf("%s is not registered under approvals", EventType)
}
