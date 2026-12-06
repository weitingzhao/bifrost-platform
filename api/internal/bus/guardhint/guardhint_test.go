package guardhint

import (
	"context"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
)

// Origin: 2026-12-05, the cockpit line's standard six asks that each ledger
// hint the station's hooks give is seen once with a record; the count was
// read from one Mac's transcripts. A hint carries its kind and session, and
// never a command.
// Control: a kind outside the pattern and a body with a command are refused.
func TestHintBody(t *testing.T) {
	b, err := Body(Hint{Hint: "ledger-stale", Session: "local_ab", Host: "mac", HintedAt: "2026-12-05T14:00:00Z"})
	if err != nil || b["hint"] != "ledger-stale" || b["hinted_at"] != "2026-12-05T14:00:00Z" || b["change"] != "recorded" {
		t.Fatalf("body %v err %v", b, err)
	}
	if b, err := Body(Hint{Hint: "x"}); err != nil || b["session"] != "-" {
		t.Errorf("a hint with no session reads session -: %v %v", b, err)
	}
	for name, h := range map[string]Hint{
		"upper case":  {Hint: "Ledger"},
		"a command":   {Hint: "git push origin main"},
		"too long":    {Hint: "a123456789012345678901234567890123456789012345678"},
		"bad session": {Hint: "x", Session: "a b"},
		"bad time":    {Hint: "x", HintedAt: "yesterday"},
	} {
		if _, err := Body(h); err == nil {
			t.Errorf("control: %s is refused", name)
		}
	}
}

// Same origin. A hint posted twice with the same kind, session, host and
// hinted_at is recorded once; the count reads kinds by the hint's own time.
// Controls: another hinted_at is appended; a hint older than the window is
// not counted.
func TestHintRecordedOnceAndCounted(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	w := actor.Writer{Actor: "thread:hint-reporter", Token: "t"}
	// first_recorded (2026-12-06, ask m_01M96N9DJV): null before any hint, so a
	// page tells "no record yet" from "zero hints" without a hard-coded date.
	if first, err := FirstRecorded(ctx, pool); err != nil || first != nil {
		t.Fatalf("first_recorded before any hint = %v, %v; want nil", first, err)
	}
	now := time.Now().UTC()
	at := now.Add(-time.Hour).Format(time.RFC3339Nano)
	if _, dup, err := Record(ctx, pool, w, Hint{Hint: "ledger-stale", Session: "s1", Host: "mac", HintedAt: at}); err != nil || dup {
		t.Fatalf("first: dup=%v err=%v", dup, err)
	}
	if id, dup, err := Record(ctx, pool, w, Hint{Hint: "ledger-stale", Session: "s1", Host: "mac", HintedAt: at}); err != nil || !dup || id != 0 {
		t.Fatalf("again: id=%d dup=%v err=%v, want nothing appended", id, dup, err)
	}
	for _, h := range []Hint{
		{Hint: "ledger-stale", Session: "s2", HintedAt: now.Add(-2 * time.Hour).Format(time.RFC3339Nano)},
		{Hint: "no-work-trailer", Session: "s1"},
		{Hint: "ledger-stale", Session: "s3", HintedAt: now.AddDate(0, 0, -10).Format(time.RFC3339Nano)},
	} {
		if _, _, err := Record(ctx, pool, w, h); err != nil {
			t.Fatal(err)
		}
	}
	kinds, err := Count(ctx, pool, now.AddDate(0, 0, -7))
	if err != nil {
		t.Fatal(err)
	}
	if len(kinds) != 2 || kinds[0].Hint != "ledger-stale" || kinds[0].Count != 2 || kinds[0].Sessions != 2 ||
		kinds[1].Hint != "no-work-trailer" || kinds[1].Count != 1 {
		t.Errorf("counts %+v, want ledger-stale 2 in 2 sessions (the 10-day-old one left out) and no-work-trailer 1", kinds)
	}
	// Recorded time, not hinted_at: the 10-day-old hint was recorded now.
	if first, err := FirstRecorded(ctx, pool); err != nil || first == nil || first.Before(now.Add(-time.Minute)) {
		t.Errorf("first_recorded = %v, %v; want the first Record's time", first, err)
	}
}
