package approvals

import "testing"

// Origin 2026-12-02 (hard-coded facts scan, item 33): which actions are
// always a hardware, network or architecture change was a list in this
// package beside the catalog; it is now the catalog's Hardware mark. A card
// of a marked action is hardware whatever the requester says; an unmarked
// action is hardware only when claimed (the positive control).
func TestHardwareFollowsTheCatalogMark(t *testing.T) {
	for _, tc := range []struct {
		a    Approval
		want bool
	}{
		{Approval{Action: "drain_node"}, true},
		{Approval{Action: "poweroff_compute_node"}, true},
		{Approval{Action: "delete_pod"}, false},
		{Approval{Action: "delete_pod", OwnerClass: OwnerClassHardware}, true},
		{Approval{Action: "no_such_action"}, false},
	} {
		if got := IsHardware(tc.a); got != tc.want {
			t.Errorf("IsHardware(%s, %q) = %v, want %v", tc.a.Action, tc.a.OwnerClass, got, tc.want)
		}
	}
}
