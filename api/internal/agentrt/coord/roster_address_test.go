package coord_test

import (
	"errors"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-02, the Console could not mail roster:11-station as the
// Owner: roster: was resolved only inside the MCP. The platform resolves it
// by seat id or name, a liaison's thread included (as the map gives it); an
// unknown seat or an unread roster is refused, and a plain address passes
// through unchanged (the control).
func TestRosterAddressResolvesSeatsAndLiaisons(t *testing.T) {
	ro := coord.Roster{Addresses: map[string]string{
		"11-station": "thread:local_f6f0f02b-0000", "station": "thread:local_f6f0f02b-0000",
		"7-payload": "thread:local_c00f7b95-0000", "bad": "codex-not-an-actor",
	}}
	for in, want := range map[string]string{"roster:11-station": "thread:local_f6f0f02b-0000", "roster:station": "thread:local_f6f0f02b-0000",
		"roster:7-payload": "thread:local_c00f7b95-0000", "thread:local_x": "thread:local_x", "owner": "owner"} {
		got, err := ro.ResolveAddress(in)
		if err != nil || got != want {
			t.Fatalf("%s: %q %v, want %q", in, got, err, want)
		}
	}
	for _, in := range []string{"roster:nobody", "roster:bad"} {
		if _, err := ro.ResolveAddress(in); !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s: %v, want invalid", in, err)
		}
	}
	if _, err := (coord.Roster{}).ResolveAddress("roster:station"); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("an unread roster resolved: %v", err)
	}
}
