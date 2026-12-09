package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"reflect"
	"testing"
	"time"
)

// m_01M9E648BQ: the running sessions are a class of the map.
func TestSessionCheckComparesTheRosterWithTheHeartbeats(t *testing.T) {
	now := time.Date(2026, 12, 9, 20, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return now }}
	if c := s.sessionCheck(context.Background(), StatusInputs{}); c.Measured {
		t.Fatalf("no roster: %+v", c)
	}
	raw, _ := json.Marshal(keptSeatRoster{Rows: []seatRow{
		{ID: "a", Kind: "owner", Session: "local_a", Harness: "claude", Mailbox: "registered"},
		{ID: "quiet", Kind: "owner", Session: "local_q", Harness: "claude", Mailbox: "registered"},
		{ID: "gone", Kind: "owner", Session: "local_g", Harness: "claude", Mailbox: "registered"},
	}})
	if err := s.kept().Write(keptSeats, raw); err != nil {
		t.Fatal(err)
	}
	ref := func(thread, from string, ago time.Duration) []SessionRef {
		return []SessionRef{NewSessionRef("claude", thread, "mac1", "2.1", from, now.Add(-ago))}
	}
	in := StatusInputs{Sessions: func(context.Context) (map[string][]SessionRef, error) {
		return map[string][]SessionRef{
			"local_a": ref("t1", "", time.Hour), "local_q": ref("t2", "", 3*24*time.Hour), "local_g": ref("t3", "", 9*24*time.Hour),
			"local_x": ref("t4", "", time.Hour), "local_side": ref("t5", "local_a", time.Hour), "run-1": ref("run-1", "", time.Hour),
			"codex-codex-w-5e88mt0rcv-1": ref("codex-codex-w-5e88mt0rcv-1", "", time.Hour),
		}, nil
	}}
	c := s.sessionCheck(context.Background(), in)
	if !c.Measured || c.Registered != 3 || c.Live != 3 ||
		!reflect.DeepEqual(c.NotLive, []string{"gone (local_g)"}) || !reflect.DeepEqual(c.NotRegistered, []string{"local_x (claude on mac1)"}) ||
		!reflect.DeepEqual(c.Running, []RunningOn{{Host: "mac1", Vendor: "claude", Version: "2.1", Sessions: 3}}) {
		t.Fatalf("%+v", c)
	}
	in.Sessions = func(context.Context) (map[string][]SessionRef, error) { return nil, errors.New("down") }
	if c := s.sessionCheck(context.Background(), in); c.Measured || len(c.NotLive) != 0 {
		t.Fatalf("unread heartbeats name no seat: %+v", c)
	}
}
