package catalog

import (
	"regexp"
	"testing"
)

// Origin: 2026-12-02, a scan of hard-coded facts found the measures' rule
// texts carrying commit ids, dates, ruling numbers and readings copied by hand;
// those come back with every reading. A rule says what it counts; when it came
// in is kept by the system (the days' rule field) and by git.
func TestRuleTextsSayWhatTheyCountNotWhen(t *testing.T) {
	history := regexp.MustCompile(`\b[0-9a-f]{8}\b|\b\d{2}-\d{2}\b|#\d{3}|\d{2}:\d{2}Z`)
	for name, rules := range map[string][]string{"walls": WallsRules, "homes": HomesRules, "landing": LandingRules, "claims": ClaimsRules} {
		for _, r := range rules {
			if m := history.FindString(r); m != "" {
				t.Errorf("%s rule carries history %q: %s", name, m, r)
			}
		}
	}
	// Positive control: the pattern catches the shape that was there.
	if !history.MatchString("1 (22b321a3, 11-26): points by structure") {
		t.Fatal("the pattern no longer catches a commit and a date")
	}
}
