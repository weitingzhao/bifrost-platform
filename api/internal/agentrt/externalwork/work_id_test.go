package externalwork

import "testing"

// 2026-12-02, the station's Codex queue: S11:TD-601 had no plan node, so the
// registration was hung on an unrelated R6:6.8. A work registers on a plan
// node (root and node) or, with neither, by a work id; half a placement, or
// neither without a work id, is refused.
func TestAWorkIsPlacedOnANodeOrByAWorkID(t *testing.T) {
	for _, c := range []struct {
		root, node, work string
		ok               bool
	}{
		{"R6", "R6:6.8", "", true},
		{"", "", "TD-601", true},
		{"", "", "W-65", true},
		{"", "", "LANE-CI", true},
		{"R6", "R6:6.8", "TD-601", true},
		{"R6", "", "", false},
		{"", "R6:6.8", "TD-601", false},
		{"", "", "", false},
		{"", "", "TD-", false},
		{"", "", "S11:TD-601", false},
	} {
		if got := placed(c.root, c.node, c.work); got != c.ok {
			t.Errorf("placed(%q, %q, %q) = %v, want %v", c.root, c.node, c.work, got, c.ok)
		}
	}
}
