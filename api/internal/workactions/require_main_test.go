package workactions

import "testing"

// 2026-12-03: plan-b87d873f-1796308662 (plugin-flex-query) read B on the
// platform and C in the plan run, whose policy ConfigMap lagged main; the apply
// run was sent requireOnMain=false and refused every object. The first case is
// that one; the last is its control.
func TestOnlyFromMainTakesTheStricterTier(t *testing.T) {
	cases := []struct {
		name    string
		tier    string
		objects []Object
		want    bool
	}{
		{"plan run says C", "B", []Object{{Tier: "B"}, {Tier: "C"}}, true},
		{"platform says C", "C", []Object{{Tier: "B"}}, true},
		{"plan run says D", "B", []Object{{Tier: "D"}}, true},
		{"both say B", "B", []Object{{Tier: "B"}, {Tier: ""}}, false},
	}
	for _, c := range cases {
		if got := onlyFromMain(c.tier, c.objects); got != c.want {
			t.Errorf("%s: onlyFromMain = %v, want %v", c.name, got, c.want)
		}
	}
}
