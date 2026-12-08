package coord_test

import (
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05, letter m_01M949KW2N: the station page had no reading
// for the asks and help letters sent to the station (only tasks were read).
// An ask or help to any of the seat's threads counts; an answer is a later
// letter of any kind back to the sender; notes to it and letters among its
// own threads do not count (their control).
func TestAsksToASeatCountAndTimeTheirAnswersPG(t *testing.T) {
	t.Parallel()
	_, db, a := conclusionDB(t)
	roster := coord.Roster{Addresses: map[string]string{"11-station": a.Actor},
		Successors: coord.Successors{"thread:local_station_old": a.Actor, "thread:local_asker_old": "thread:local_asker"},
		Seats:      map[string][]string{a.Actor: {"station"}, "thread:local_asker": {"coordination", "plan"}}}
	threads, err := roster.ThreadsOf("roster:11-station")
	if err != nil || len(threads) != 2 || threads[0] != a.Actor || threads[1] != "thread:local_station_old" {
		t.Fatalf("threads: %v, %v", threads, err)
	}
	since := time.Now().Add(-time.Minute)
	for _, th := range []string{"thread:local_station_old", "thread:local_asker", "thread:local_asker_old", "thread:local_stranger"} {
		_, _, err := artifact.UploadArtifact(ctx, db, actor.Writer{Actor: th, Token: "fixture"}, "message", "text/plain", []byte("register "+th))
		ok(t, err)
	}
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		for _, m := range []struct{ from, to, kind string }{
			{"owner", a.Actor, "ask"},                                  // answered below
			{"thread:local_asker", "thread:local_station_old", "help"}, // to the earlier thread, open
			{"owner", a.Actor, "note"},                                 // not an ask
			{"thread:local_station_old", a.Actor, "ask"},               // among its own threads
			{"thread:local_asker_old", a.Actor, "ask"},                 // a line's earlier thread: that line
			{"thread:local_stranger", a.Actor, "ask"},                  // seated nowhere: unknown
		} {
			if _, err := coord.PostMessage(ctx, tx, m.from, m.to, m.kind, []byte("x")); err != nil {
				return err
			}
		}
		return nil
	}))
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, err := coord.PostMessage(ctx, tx, a.Actor, "owner", "note", []byte("answered as a note"))
		return err
	}))
	got, err := coord.ReadAsksTo(ctx, db, "roster:11-station", threads, since, time.Now().Add(time.Second), roster.LineOf)
	ok(t, err)
	if got.Asked != 4 || got.ByKind["ask"] != 3 || got.ByKind["help"] != 1 || got.Answered != 1 || got.Unanswered != 3 {
		t.Fatalf("got %+v, want four asks, one answered", got)
	}
	// Origin: letter m_01M99ZPXM3B8: who asks the station, by line; the
	// seat's own thread is left out, as from asked.
	sum := 0
	for _, n := range got.ByFrom {
		sum += n
	}
	if got.ByFrom["owner"] != 1 || got.ByFrom["coordination"] != 2 || got.ByFrom[coord.LineUnknown] != 1 || got.ByFrom["station"] != 0 || sum != got.Asked {
		t.Fatalf("by_from %v, want owner 1, coordination 2 (the asker and its earlier thread), unknown 1", got.ByFrom)
	}
	if got.ReplyMedianSeconds == nil || *got.ReplyMedianSeconds < 0 || got.OpenOldestSeconds == nil {
		t.Fatalf("waits: %+v", got)
	}
	if _, err := coord.ReadAsksTo(ctx, db, "x", threads, time.Now().Add(-8*24*time.Hour), time.Now(), nil); err == nil {
		t.Fatal("read more than a week back")
	}
}
