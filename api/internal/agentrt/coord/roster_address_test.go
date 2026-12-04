package coord_test

import (
	"encoding/json"
	"errors"
	"strings"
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

// Origin: 2026-12-03, ledger 8-2-comm-desk/I27: mail follows the reporting
// lines. team:<seat> goes to each direct report's thread once, the sender
// left out; up goes to the sender's superior, the Owner at the top; an
// address that resolves to nobody is refused, and roster: and a plain
// address resolve as before (the controls).
func TestTeamAndUpFollowTheReportingLines(t *testing.T) {
	ro := coord.Roster{
		Addresses:   map[string]string{"8-0-lead": "thread:local_lead", "lead": "thread:local_lead", "8-2-comm-desk": "thread:local_comm", "8-3-ci": "thread:local_ci", "8-4-idle": ""},
		SeatIDs:     map[string]string{"8-0-lead": "8-0-lead", "lead": "8-0-lead", "8-2-comm-desk": "8-2-comm-desk", "8-3-ci": "8-3-ci", "8-4-idle": "8-4-idle"},
		ReportsTo:   map[string]string{"8-0-lead": "owner", "8-2-comm-desk": "8-0-lead", "8-3-ci": "8-0-lead", "8-4-idle": "8-0-lead"},
		ThreadSeats: map[string][]string{"thread:local_lead": {"8-0-lead"}, "thread:local_comm": {"8-2-comm-desk"}},
	}
	check := func(to, from string, want ...string) {
		t.Helper()
		got, err := ro.Recipients(to, from)
		if err != nil || strings.Join(got, ",") != strings.Join(want, ",") {
			t.Fatalf("%s from %s: %v %v, want %v", to, from, got, err, want)
		}
	}
	check("team:lead", "owner", "thread:local_comm", "thread:local_ci")
	check("team:8-0-lead", "thread:local_comm", "thread:local_ci")
	check("up", "thread:local_comm", "thread:local_lead")
	check("up", "thread:local_lead", "owner")
	check("roster:8-3-ci", "owner", "thread:local_ci")
	check("thread:local_x", "owner", "thread:local_x")
	for _, c := range [][2]string{{"team:8-3-ci", "owner"}, {"team:nobody", "owner"}, {"up", "thread:local_stranger"}} {
		if _, err := ro.Recipients(c[0], c[1]); !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%s from %s: %v, want invalid", c[0], c[1], err)
		}
	}
	if _, err := (coord.Roster{}).Recipients("team:lead", "owner"); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("unread reporting lines resolved: %v", err)
	}
}

// 2026-12-04, ledger 8-2-comm-desk/I27: a receiver of a team: letter could
// not tell it from one to itself; the envelope now names the address.
func TestWithVia(t *testing.T) {
	env := []byte(`{"v":1,"type":"note","summary":"s","text":"t"}`)
	var got map[string]any
	if err := json.Unmarshal(coord.WithVia(env, "team:8-2-comm-desk"), &got); err != nil || got["via"] != "team:8-2-comm-desk" || got["text"] != "t" || got["summary"] != "s" {
		t.Fatalf("an envelope: %v %v", got, err)
	}
	for _, body := range []string{`plain text`, `{"v":2,"type":"note","summary":"s"}`, `{"v":1,"summary":"s"}`, `[1]`} {
		if out := coord.WithVia([]byte(body), "up"); string(out) != body {
			t.Fatalf("%s changed to %s", body, out)
		}
	}
}
