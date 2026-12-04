package coord_test

import (
	"errors"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, LAW-18 s2: the workshop's Stop hook counts the turns
// whose reply said it noted something and the ones that wrote into no home;
// the store keeps one record per turn, so a hook that resends a turn does not
// count it twice, and the readings sum by Chicago week.
func TestMemoryNotedCountsPG(t *testing.T) {
	t.Parallel()
	_, pool, _ := conclusionDB(t)
	station := actor.Writer{Actor: "thread:local_station", Token: "station"}
	bad := []coord.NotedCount{
		{Session: "local_0123abcd", Turn: "t1", Said: 1, Unwritten: 2, Lexicon: "v1", Harness: "claude"},
		{Session: "848519f3", Turn: "t1", Said: 1, Lexicon: "v1", Harness: "claude"},
		{Session: "local_0123abcd", Turn: "t1", Said: 1, Lexicon: "1", Harness: "claude"},
		{Session: "local_0123abcd", Turn: "t 1", Said: 1, Lexicon: "v1", Harness: "claude"},
		// 2026-12-03 TD-608: a UUID session is a Codex one; claude keeps local_<id>.
		{Session: "0a5e0000-1203-4000-8000-000000000003", Turn: "t1", Said: 1, Lexicon: "v1", Harness: "claude"},
		{Session: "0A5E0000-1203-4000-8000-000000000003", Turn: "t1", Said: 1, Lexicon: "v1", Harness: "codex"},
	}
	for _, c := range bad {
		if _, err := coord.RecordNotedCounts(ctx, pool, station, []coord.NotedCount{c}); !errors.Is(err, eventlog.ErrInvalid) {
			t.Fatalf("%+v: %v, want invalid", c, err)
		}
	}
	lastWeek := time.Date(2026, 11, 24, 18, 0, 0, 0, time.UTC) // Tuesday: the week of Monday 11-23
	thisWeek := time.Date(2026, 12, 1, 18, 0, 0, 0, time.UTC)  // Tuesday: the week of Monday 11-30
	counts := []coord.NotedCount{
		{Session: "local_0123abcd", Turn: "t1", Said: 2, Unwritten: 1, Lexicon: "v1", Harness: "claude", At: lastWeek},
		{Session: "local_0123abcd", Turn: "t2", Said: 1, Unwritten: 0, Lexicon: "v1", Harness: "claude", At: thisWeek},
	}
	n, err := coord.RecordNotedCounts(ctx, pool, station, counts)
	ok2(t, err)
	if n != 2 {
		t.Fatalf("recorded %d, want 2", n)
	}
	n, err = coord.RecordNotedCounts(ctx, pool, station, counts[:1])
	ok2(t, err)
	if n != 0 {
		t.Fatalf("a resent turn recorded %d, want 0", n)
	}
	r, err := coord.ReadMemoryReadings(ctx, pool, memoryRoster)
	ok2(t, err)
	want := []coord.NotedWeek{{Week: "2026-11-23", Turns: 1, Said: 2, Unwritten: 1}, {Week: "2026-11-30", Turns: 1, Said: 1, Unwritten: 0}}
	if len(r.Noted.Weeks) != 2 || r.Noted.Weeks[0] != want[0] || r.Noted.Weeks[1] != want[1] {
		t.Fatalf("weeks: %+v, want %+v", r.Noted.Weeks, want)
	}
	if r.Noted.ZeroWeeks != 1 || r.Noted.Said != 3 || r.Noted.Unwritten != 1 {
		t.Fatalf("sums: %+v", r.Noted)
	}
	// 2026-12-03 TD-608: a Codex session reports under its rollout UUID.
	codex := []coord.NotedCount{{Session: "0a5e0000-1203-4000-8000-000000000003", Turn: "t1", Said: 1, Lexicon: "v1", Harness: "codex", At: thisWeek}}
	n, err = coord.RecordNotedCounts(ctx, pool, station, codex)
	ok2(t, err)
	if n != 1 {
		t.Fatalf("a codex turn recorded %d, want 1", n)
	}
}
