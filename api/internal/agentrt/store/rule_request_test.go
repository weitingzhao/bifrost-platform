package store

import (
	"strings"
	"testing"
)

// The entry's own refusal of retired rule kinds was a second copy of what the
// parser already refuses (the legislation line's sweep, 2026-12-02): a retired
// kind is still refused, by rules.KindOf, before anything is stored.
func TestRuleRequestRefusesRetiredKinds(t *testing.T) {
	t.Parallel()
	for _, id := range []string{"landing", "budget:dev", "job:land", "routing"} {
		text := []byte(`{"rule_id":"` + id + `","rule_version":1,"direction":"initial"}`)
		if _, err := ruleRequest(id, text); err == nil || !strings.Contains(err.Error(), "none of plan-standing") {
			t.Errorf("%s: %v", id, err)
		}
	}
}
