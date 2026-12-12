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

// Origin: task m_01M99YTPXRASCJFYA33YVAZWAH: the Bus block saw only the
// roster's seats (catalog workforce), not the mail off the roster nor the
// totals. A seat's earlier thread counts to the thread sitting it now; a
// thread the roster seats nowhere goes to off_roster; acknowledged letters
// and the status board's mailbox count nowhere (their control).
func TestEveryMailboxsBacklogIsCountedOnceAndOffTheRosterApartPG(t *testing.T) {
	t.Parallel()
	_, db, a := conclusionDB(t)
	old, stranger := "thread:local_mb_old", "thread:local_mb_stranger"
	for _, th := range []string{old, stranger} {
		_, _, err := artifact.UploadArtifact(ctx, db, actor.Writer{Actor: th, Token: "fixture"}, "message", "text/plain", []byte("register "+th))
		ok(t, err)
	}
	roster := coord.Roster{ThreadSeats: map[string][]string{a.Actor: {"8-2-comm-desk"}},
		SeatTitles: map[string]string{"8-2-comm-desk": "Base · Bus"},
		Successors: coord.Successors{old: a.Actor}}
	before, err := coord.ReadMailboxes(ctx, db, roster, time.Now())
	ok(t, err)
	var acked string
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		for _, m := range []struct{ from, to string }{
			{"owner", a.Actor}, {"owner", old}, {"owner", stranger}, {"owner", stranger}, {"owner", coord.StatusBoard},
		} {
			if _, err := coord.PostMessage(ctx, tx, m.from, m.to, "note", []byte("x")); err != nil {
				return err
			}
		}
		id, err := coord.PostMessage(ctx, tx, "owner", a.Actor, "note", []byte("read"))
		acked = id
		return err
	}))
	_, err = coord.AckMessages(ctx, db, a, []string{acked})
	ok(t, err)
	got, err := coord.ReadMailboxes(ctx, db, roster, time.Now())
	ok(t, err)
	if d := got.Totals.Unread - before.Totals.Unread; d != 4 {
		t.Fatalf("totals grew by %d, want 4 (two to the seat, two off the roster): %+v", d, got.Totals)
	}
	var box *coord.Mailbox
	for i := range got.Boxes {
		if got.Boxes[i].Actor == a.Actor {
			box = &got.Boxes[i]
		}
		if got.Boxes[i].Actor == old || got.Boxes[i].Actor == stranger || got.Boxes[i].Actor == coord.StatusBoard {
			t.Errorf("box %s listed", got.Boxes[i].Actor)
		}
	}
	if box == nil || box.Unread != 2 || box.Seat == nil || *box.Seat != "8-2-comm-desk" || box.Title != "Base · Bus" || box.LastReadAt == nil {
		t.Fatalf("seat box %+v, want 2 unread (its earlier thread's included), seat and title, a last read", box)
	}
	if got.OffRoster.Unread-before.OffRoster.Unread != 2 || got.OffRoster.OldestUnreadAt == nil {
		t.Fatalf("off_roster %+v, want the stranger's two", got.OffRoster)
	}
	sum := got.OffRoster.Unread
	for _, b := range got.Boxes {
		sum += b.Unread
	}
	if sum != got.Totals.Unread || time.Since(*got.Totals.OldestUnreadAt) < 0 {
		t.Fatalf("boxes and off_roster sum to %d, totals %d", sum, got.Totals.Unread)
	}
}

// Origin: the Lobby's Unread mail block (m_01M9JDV2E1H4Y0945JMG66HBAY) could
// not say which mailbox owes an answer past 4 hours: only the oldest unread
// letter was given. An ask the recipient read but did not answer is still
// open; one it answered is not; a mailbox with no unread mail but an open ask
// is listed.
func TestAMailboxSaysTheAsksItHasNotAnsweredPG(t *testing.T) {
	t.Parallel()
	_, db, a := conclusionDB(t)
	asker := "thread:local_mb_asker"
	_, _, err := artifact.UploadArtifact(ctx, db, actor.Writer{Actor: asker, Token: "fixture"}, "message", "text/plain", []byte("register "+asker))
	ok(t, err)
	roster := coord.Roster{ThreadSeats: map[string][]string{a.Actor: {"8-2-comm-desk"}, asker: {"0-2-catalog"}}}
	var read string
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		read, err = coord.PostMessage(ctx, tx, asker, a.Actor, "ask", []byte("old"))
		return err
	}))
	_, err = coord.AckMessages(ctx, db, a, []string{read})
	ok(t, err)
	later := time.Now().Add(5 * time.Hour)
	got, err := coord.ReadMailboxes(ctx, db, roster, later)
	ok(t, err)
	var box *coord.Mailbox
	for i := range got.Boxes {
		if got.Boxes[i].Actor == a.Actor {
			box = &got.Boxes[i]
		}
	}
	if box == nil || box.OpenAsks.OpenAsks != 1 || box.OpenAsksOver4h != 1 || box.OldestOpenAskAt == nil || later.Sub(*box.OldestOpenAskAt) < 4*time.Hour {
		t.Fatalf("box %+v, want the read, unanswered ask open and over 4 hours", box)
	}
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, err := coord.PostMessage(ctx, tx, a.Actor, asker, "answer", []byte("here"))
		return err
	}))
	got, err = coord.ReadMailboxes(ctx, db, roster, later)
	ok(t, err)
	for _, b := range got.Boxes {
		if b.Actor == a.Actor && b.OpenAsks.OpenAsks != 0 {
			t.Fatalf("box %+v: the ask was answered", b)
		}
	}
}
