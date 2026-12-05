package server

import (
	"os"
	"regexp"
	"slices"
	"strconv"
	"testing"
)

// Origin: 2026-12-05, the Console's live activity read
// GET /api/v1/lineage?days=2 after a PROD rollout and waited 16.3 s: the
// start built only the 90-day window and the cache is kept per window. Every
// window the Console reads is built at start.
// Control: the 90-day window the ledger reads stays first.
func TestLineageWarmCoversConsoleWindow(t *testing.T) {
	src, err := os.ReadFile("../../../console/src/pages/brief/liveActivity.ts")
	if err != nil {
		t.Fatal(err)
	}
	m := regexp.MustCompile(`LINEAGE_PATH = '/api/v1/lineage\?days=(\d+)'`).FindSubmatch(src)
	if m == nil {
		t.Fatal("LINEAGE_PATH with its days not found in liveActivity.ts")
	}
	days, _ := strconv.Atoi(string(m[1]))
	if !slices.Contains(lineageWarmWindows, days) {
		t.Errorf("the Console reads lineage days=%d; lineageWarmWindows %v does not build it at start", days, lineageWarmWindows)
	}
	if lineageWarmWindows[0] != 90 {
		t.Errorf("control: the ledger's 90-day window is built first, got %v", lineageWarmWindows)
	}
}
