package lineage

import (
	"slices"
	"testing"
)

// Origin 2026-12-04: the CI line's ledger item with work LANE-CI-WALLS read
// unmeasured although four commits on main carry that trailer; the Work
// parser kept only LETTERS-SEGMENT ids. Positive control: unassigned and a
// value with a space still name nothing.
func TestWorkTrailerKeepsEveryOneTokenID(t *testing.T) {
	cases := map[string][]string{
		"LANE-CI-WALLS":                {"LANE-CI-WALLS"},
		"d5-ledger-percent":            {"d5-ledger-percent"},
		"TD-391, W-31":                 {"TD-391", "W-31"},
		"releasepolicy-867, LANE-C":    {"releasepolicy-867", "LANE-C"},
		"unassigned":                   {},
		"Unassigned":                   {},
		"two words":                    {},
		"LANE-CI-WALLS, LANE-CI-WALLS": {"LANE-CI-WALLS"},
	}
	for val, want := range cases {
		_, tr := parseMessage("subject\n\nbody\n\nWork: " + val + "\nChange-Id: I0\n")
		if got := tr.work; !slices.Equal(got, want) {
			t.Errorf("Work: %q -> %q, want %q", val, got, want)
		}
	}
}
