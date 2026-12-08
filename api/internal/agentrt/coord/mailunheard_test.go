package coord_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-05, eighteen letters to the metrics line waited unread from
// 12:55 to 14:57 CT while its doorbell was down (letter m_01M940Q89A). A
// thread is unheard when its oldest unread letter has waited 30 minutes and
// it has shown no sign of life since that letter came; a letter younger than
// 30 minutes, or no letter, is not; a sign after it lists the thread busy
// (its control).
func TestAThreadIsUnheardWhenItsLettersWaitWithNoSignOfLife(t *testing.T) {
	now := time.Date(2026, 12, 5, 21, 0, 0, 0, time.UTC)
	oldest := now.Add(-2 * time.Hour)
	unread := map[string]coord.Pending{
		"thread:local_deaf":  {Count: 18, Oldest: oldest},
		"thread:local_alive": {Count: 2, Oldest: oldest},
		"thread:local_stale": {Count: 3, Oldest: oldest},
		"thread:local_fresh": {Count: 1, Oldest: now.Add(-10 * time.Minute)},
		"thread:local_lone":  {Count: 3, Oldest: oldest},
		"thread:local_none":  {},
	}
	before, recent, stale := oldest.Add(-time.Hour), now.Add(-5*time.Minute), oldest.Add(time.Minute)
	last := map[string]time.Time{"thread:local_deaf": before, "thread:local_alive": recent, "thread:local_stale": stale}
	openers := map[string]string{"thread:local_deaf": "thread:local_opener", "thread:local_lone": "thread:local_lone"}
	got := coord.UnheardOf(unread, last, openers, now)
	if len(got) != 4 {
		t.Fatalf("got %+v, want the alive, the deaf, the lone and the stale thread", got)
	}
	alive, deaf, lone, staleU := got[0], got[1], got[2], got[3]
	// 12-05, letter m_01M94381YY: a thread whose last sign came after its
	// oldest letter but 119 minutes ago is silent, not busy.
	if staleU.Thread != "thread:local_stale" || staleU.Busy {
		t.Fatalf("stale: %+v, want it not busy", staleU)
	}
	// 12-05, letter m_01M941K66N: a thread busy in a long foreground wait
	// moves and does not read; it is listed busy, not said.
	if alive.Thread != "thread:local_alive" || !alive.Busy || deaf.Busy || lone.Busy {
		t.Fatalf("busy: %+v %+v %+v, want only the alive thread busy", alive, deaf, lone)
	}
	if deaf.Thread != "thread:local_deaf" || deaf.Opener != "thread:local_opener" || deaf.Unread != 18 || deaf.WaitingMinutes != 120 || deaf.LastSign == nil || !deaf.LastSign.Equal(before) {
		t.Fatalf("deaf: %+v", deaf)
	}
	if lone.Thread != "thread:local_lone" || lone.Opener != "" || lone.LastSign != nil {
		t.Fatalf("lone (no sign ever, opener itself left out): %+v", lone)
	}
	b := coord.MailUnheardBody(deaf)
	if b["subject"] != "thread:local_opener" || b["change"] != coord.MailUnheardToOpener || b["opener"] != "thread:local_opener" {
		t.Fatalf("deaf body: %v, want it said to the opener", b)
	}
	if b := coord.MailUnheardBody(lone); b["subject"] != "thread:local_lone" || b["change"] != coord.MailUnheardNoOpener || b["opener"] != nil {
		t.Fatalf("lone body: %v, want it said with no opener", b)
	}
}

// Origin: as TestAThreadIsUnheardWhenItsLettersWaitWithNoSignOfLife. The mail
// watch says an unheard thread to its opener once per oldest unread letter,
// not again within the hour; nothing once the letter is read, nothing with
// the signs of life unread, nothing for a thread of an ended seat (12-08,
// letter m_01M9AJFQDBS8VPRPKKBWAEXR4T).
func TestAnUnheardThreadIsSaidToItsOpenerOncePG(t *testing.T) {
	t.Parallel()
	_, db, a := conclusionDB(t)
	var id string
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		id, err = coord.PostMessage(ctx, tx, "owner", a.Actor, "note", []byte("are you there"))
		return err
	}))
	sides := func(context.Context, time.Time) ([]coord.Side, bool) {
		return []coord.Side{{Thread: "local_conclusion", OpenedBy: "local_mail_opener", LastBeat: time.Now().Add(-2 * time.Hour)}}, true
	}
	signsRead := true
	activity := func(_ context.Context, threads []string) (map[string]time.Time, bool) {
		return map[string]time.Time{a.Actor: time.Now().Add(-3 * time.Hour)}, signsRead
	}
	said := func() int {
		var n int
		ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_type = $1 AND body_json->>'subject' = 'thread:local_mail_opener' AND body_json->>'thread' = $2`, coord.MailUnheardType, a.Actor).Scan(&n)
		}))
		return n
	}
	now := time.Now()
	if n, err := coord.FlagUnheardMail(ctx, db, sides, activity, nil, nil, now); err != nil || n != 0 {
		t.Fatalf("a letter just sent: wrote %d, %v", n, err)
	}
	if n, err := coord.FlagUnheardMail(ctx, db, sides, activity, nil, map[string]bool{a.Actor: true}, now.Add(40*time.Minute)); err != nil || n != 0 || said() != 0 {
		t.Fatalf("a thread of an ended seat: wrote %d, %d said, %v", n, said(), err)
	}
	if n, err := coord.FlagUnheardMail(ctx, db, sides, activity, nil, nil, now.Add(40*time.Minute)); err != nil || n != 1 || said() != 1 {
		t.Fatalf("40 minutes unheard: wrote %d, %d said, %v", n, said(), err)
	}
	if n, _ := coord.FlagUnheardMail(ctx, db, sides, activity, nil, nil, now.Add(50*time.Minute)); n != 0 {
		t.Fatal("said twice for one letter")
	}
	signsRead = false
	if n, _ := coord.FlagUnheardMail(ctx, db, sides, activity, nil, nil, now.Add(3*time.Hour)); n != 0 {
		t.Fatal("said with the signs of life unread")
	}
	signsRead = true
	busy := func(_ context.Context, threads []string) (map[string]time.Time, bool) {
		return map[string]time.Time{a.Actor: now.Add(3*time.Hour - time.Minute)}, true
	}
	if n, _ := coord.FlagUnheardMail(ctx, db, sides, busy, nil, nil, now.Add(3*time.Hour)); n != 0 {
		t.Fatal("said a busy thread")
	}
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error { return coord.AckMessage(ctx, tx, a.Actor, id) }))
	if n, _ := coord.FlagUnheardMail(ctx, db, sides, activity, nil, nil, now.Add(3*time.Hour)); n != 0 {
		t.Fatal("said after the letter was read")
	}
}
