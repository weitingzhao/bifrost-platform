package catalog

import "testing"

// m_01M9EMFWD8: a seat's page is the lobby at its domain; a temporary seat's is
// its inviter's; a seat no domain names has its Board, and is said to have none.
func TestASeatsPage(t *testing.T) {
	k := UIBlocks{
		Domains: []UIDomain{{ID: "ci", Seats: []string{"3-4"}, Preset: "ci"}, {ID: "audit", Seats: []string{"12-audit"}, Preset: "verify"}, {ID: "ui", Seats: []string{"ui-*"}, Preset: "architecture"}, {ID: "metrics", Seats: []string{"8-3"}}},
		Presets: []UIPreset{{ID: "ci", URL: "#brief?preset=ci"}, {ID: "verify", URL: "#brief?preset=verify&line=<line>"}, {ID: "architecture", URL: "#brief?preset=architecture&line=10-cockpit"}},
		Whole:   []string{"company-coordinator"},
	}
	for _, c := range []struct {
		seat, inviter, page string
		found               bool
	}{
		{"3-4", "", "#brief?preset=ci", true},
		{"12-audit", "", "#brief?preset=verify", true},
		{"ui-tour", "", "#brief?preset=architecture&line=10-cockpit", true},
		{"8-3", "", "#brief?at=metrics", true},
		{"visit-1", "3-4", "#brief?preset=ci", true},
		{"company-coordinator", "", "#brief", true},
		{"9-tenant", "", "#brief?preset=plan&line=9-tenant", false},
	} {
		if page, found := k.PageOf(c.seat, "", c.inviter); page != c.page || found != c.found {
			t.Errorf("%s: %s %v", c.seat, page, found)
		}
	}
}
