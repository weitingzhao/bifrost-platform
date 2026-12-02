package coord_test

import (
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
