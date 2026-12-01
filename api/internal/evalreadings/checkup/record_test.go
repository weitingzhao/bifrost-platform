package checkup

import (
	"context"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
)

// Origin: 2026-11-30, a checker posts again when its reply is lost; the same
// item, repo, commit, rule and checked_at is recorded once. The controls:
// another checked_at and another rule are each appended.
func TestARecordPostedTwiceIsRecordedOnce(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:checker", Token: "t"}
	body := func(r Report) map[string]any {
		b, err := Body(r)
		if err != nil {
			t.Fatal(err)
		}
		Platform(b, r, Tree{Files: []string{"a.go"}, FilesSHA256: shaB}, []UniverseRepo{{Repo: r.Repo, Commit: commitA}})
		return b
	}
	first, dup, err := Record(ctx, pool, w, body(good()))
	if err != nil || dup || first == 0 {
		t.Fatalf("first post: id=%d dup=%v err=%v", first, dup, err)
	}
	again, dup, err := Record(ctx, pool, w, body(good()))
	if err != nil || !dup || again != 0 {
		t.Fatalf("second post: id=%d dup=%v err=%v, want nothing appended", again, dup, err)
	}
	later := good()
	later.CheckedAt = "2026-11-30T11:00:00-06:00"
	otherRule := good()
	otherRule.Rule = "comments_scan.py 4"
	for name, r := range map[string]Report{"other checked_at": later, "other rule": otherRule} {
		if _, dup, err := Record(ctx, pool, w, body(r)); err != nil || dup {
			t.Errorf("%s: dup=%v err=%v, want appended", name, dup, err)
		}
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_stream_id = $1`, Stream).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 3 {
		t.Errorf("%d events on the stream, want 3", n)
	}
}
