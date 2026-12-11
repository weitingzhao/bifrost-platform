package coord_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, seat.ask.overdue m_01M8ST47: an ask went to a seat
// whose session had read none of its 8 letters in 9 days, and the sender
// heard nothing until the overdue alarm. The answer to a send counts the
// receiver's other mail and says so once a letter has waited a day unread
// with nothing read since; a receiver that reads is not flagged.
func TestASendTellsTheSenderTheReceiverIsIdlePG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	first, err := coord.SendMessage(ctx, pool, a, "owner", "note", []byte("first"), "")
	ok2(t, err)
	just, err := coord.SendMessage(ctx, pool, a, "owner", "ask", []byte("second"), "")
	ok2(t, err)

	now, err := coord.ReadRecipientMail(ctx, pool, "owner", just, time.Now())
	ok2(t, err)
	if now.Unread != 1 || now.OldestUnreadAt == nil || now.LastReadAt != nil || now.Note != "" {
		t.Fatalf("fresh: %+v, want 1 unread, never read, no note", now)
	}
	later := time.Now().Add(25 * time.Hour)
	idle, err := coord.ReadRecipientMail(ctx, pool, "owner", just, later)
	ok2(t, err)
	if !strings.Contains(idle.Note, "never read") || !strings.Contains(idle.Note, "1 unread") {
		t.Fatalf("a day later: note %q, want the receiver flagged as never reading", idle.Note)
	}

	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error { return coord.AckMessage(ctx, tx, "owner", first) }))
	read, err := coord.ReadRecipientMail(ctx, pool, "owner", just, later)
	ok2(t, err)
	all, err := coord.ReadAllMail(ctx, pool)
	ok2(t, err)
	whole, err := coord.ReadRecipientMail(ctx, pool, "owner", "", later)
	ok2(t, err)
	if got := all["owner"]; got.Unread != 1 || got.Unread != whole.Unread || got.LastReadAt == nil || !got.LastReadAt.Equal(*whole.LastReadAt) {
		t.Fatalf("all mailboxes at once: %+v, one by one %+v", got, whole)
	}
	if read.Unread != 0 || read.LastReadAt == nil || read.Note != "" {
		t.Fatalf("after a read: %+v, want nothing unread and no note (positive control for the note above)", read)
	}
}

// Origin: 2026-12-02, the first report_status after the receiver note went
// out was told the status board has nobody reading it; the board is read by
// the platform, not as mail, so it is left out. A thread is its control.
func TestTheStatusBoardIsNotToldAsAMailbox(t *testing.T) {
	if coord.ReadsMail(coord.StatusBoard) || !coord.ReadsMail("thread:local_0123abcd") {
		t.Fatal("the board must be left out and a thread kept")
	}
}

// Origin: 2026-12-02, three mailboxes held 78 to 153 unread letters, most a
// week or more old, and a receiver could clear them only 100 ids at a time.
// ArchiveOlder acknowledges the caller's own letters older than the days
// given, and leaves newer ones (its control); the letters stay, as read.
func TestArchiveOlderClearsOnlyTheOldBacklogPG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	var ids []string
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		for _, b := range []string{"one", "two"} {
			id, err := coord.PostMessage(ctx, tx, "owner", a.Actor, "note", []byte(b))
			if err != nil {
				return err
			}
			ids = append(ids, id)
		}
		return nil
	}))
	if _, err := coord.ArchiveOlder(ctx, pool, a, 0, time.Now()); !errors.Is(err, eventlog.ErrInvalid) {
		t.Fatalf("0 days: %v, want invalid", err)
	}
	none, err := coord.ArchiveOlder(ctx, pool, a, 1, time.Now())
	ok2(t, err)
	if len(none) != 0 {
		t.Fatalf("fresh letters archived: %v", none)
	}
	got, err := coord.ArchiveOlder(ctx, pool, a, 1, time.Now().Add(48*time.Hour))
	ok2(t, err)
	if len(got) != 2 || got[0] != ids[0] || got[1] != ids[1] {
		t.Fatalf("archived %v, want %v", got, ids)
	}
	left, err := coord.Unread(ctx, pool, a, 100)
	ok2(t, err)
	if len(left) != 0 {
		t.Fatalf("still unread: %d", len(left))
	}
}
