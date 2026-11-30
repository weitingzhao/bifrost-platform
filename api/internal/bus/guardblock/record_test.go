package guardblock

import (
	"context"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
)

// Origin: 2026-11-30, #804: 1,295 guard.block.recorded events from 11-21 to
// 11-30 were about half repeats, posted again when a reply was lost or when
// two reporters replayed one log. A block posted twice with the same rule,
// session, host and blocked_at is recorded once. The controls: another host,
// another blocked_at, and a block without blocked_at (two real refusals
// cannot be told apart) are each appended.
func TestABlockPostedTwiceIsRecordedOnce(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:guard-reporter", Token: "t"}
	at := "2026-11-30T15:51:08.254Z"
	first, dup, err := Record(ctx, pool, w, Block{Rule: "owner", Session: "s1", Host: "mac", BlockedAt: at})
	if err != nil || dup {
		t.Fatalf("first post: dup=%v err=%v", dup, err)
	}
	again, dup, err := Record(ctx, pool, w, Block{Rule: "owner", Session: "s1", Host: "mac", BlockedAt: at})
	if err != nil || !dup || again != 0 || first == 0 {
		t.Fatalf("second post: id=%d dup=%v err=%v (first %d), want nothing appended", again, dup, err, first)
	}
	for name, b := range map[string]Block{
		"other host":       {Rule: "owner", Session: "s1", Host: "mini", BlockedAt: at},
		"other blocked_at": {Rule: "owner", Session: "s1", Host: "mac", BlockedAt: "2026-11-30T15:51:09Z"},
		"no blocked_at":    {Rule: "owner", Session: "s1", Host: "mac"},
	} {
		if _, dup, err := Record(ctx, pool, w, b); err != nil || dup {
			t.Errorf("%s: dup=%v err=%v, want appended", name, dup, err)
		}
	}
	if _, dup, _ := Record(ctx, pool, w, Block{Rule: "owner", Session: "s1", Host: "mac"}); dup {
		t.Error("a block without blocked_at was taken as a repeat")
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_stream_id = $1`, Stream).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 5 {
		t.Errorf("%d events on the stream, want 5", n)
	}
}
