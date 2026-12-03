package lawstore_test

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

// Origin: 2026-12-03, a seat's card lists the laws it works under from the
// register (station's seat-onboarding work); a ZONE no place in the domain
// cites is left out, every system-wide law stays.
func TestApplicableToKeepsSystemLawsAndCitedZones(t *testing.T) {
	t.Parallel()
	law := func(code string, domains ...string) lawstore.LawView {
		v := lawstore.LawView{Domains: domains}
		v.Code = code
		return v
	}
	laws := []lawstore.LawView{law("DAO-1"), law("CORE-1"), law("LAW-17", "approvals"), law("ZONE-1", "ui"), law("ZONE-3", "plan", "ui"), law("ZONE-4")}
	got := lawstore.ApplicableTo(laws, "plan")
	want := []string{"DAO-1", "CORE-1", "LAW-17", "ZONE-3"}
	if len(got) != len(want) {
		t.Fatalf("got %d laws, want %v", len(got), want)
	}
	for i, l := range got {
		if l.Code != want[i] {
			t.Fatalf("law %d is %s, want %s", i, l.Code, want[i])
		}
	}
	// Positive control for the filter: the same register for ui keeps ZONE-1.
	if ui := lawstore.ApplicableTo(laws, "ui"); len(ui) != 5 {
		t.Fatalf("ui: got %d laws, want 5", len(ui))
	}
	if lawstore.ValidDomain("Plan;") || !lawstore.ValidDomain("plan") {
		t.Fatal("ValidDomain")
	}
}
