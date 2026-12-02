package ciconfig

import (
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"testing"
)

// platform CI's resolve-infra step (infra pipeline-ci-platform.yaml) reads the
// infra pin with this one-line pattern and clones infra main when it does not
// match, so a units.yaml that writes the pin another way would let platform CI
// drift with infra main again without a word (approvals review of infra
// 615fb178, 2026-12-02). Keep the pattern in step with that step's script.
var infraPinLine = regexp.MustCompile(`(?m)^\s*bifrost-trade-infra:\s*\{\s*commit:\s*([0-9a-f]{40})\b`)

func TestUnitsYAMLPinsInfraOnOneLine(t *testing.T) {
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller")
	}
	raw, err := os.ReadFile(filepath.Join(filepath.Dir(file), "..", "..", "..", "bifrost.units.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if got := infraPinLine.FindAllSubmatch(raw, -1); len(got) != 1 {
		t.Fatalf("bifrost.units.yaml must pin bifrost-trade-infra once as `bifrost-trade-infra: {commit: <40 hex>, ...}`; found %d", len(got))
	}
	// Positive control: the multi-line form the step would not read.
	if infraPinLine.Match([]byte("  bifrost-trade-infra:\n    commit: " + "0123456789abcdef0123456789abcdef01234567\n")) {
		t.Fatal("pattern accepts a multi-line pin the step does not read")
	}
}
