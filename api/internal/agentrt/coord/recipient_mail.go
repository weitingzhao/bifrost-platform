package coord

// How the receiver of a letter is keeping up with its mail, told to the
// sender in the answer to POST /messages, so a letter to a mailbox nobody
// reads is known when it is sent rather than when seat.ask.overdue rings
// four hours later. The platform says what it counts; whom to write instead
// is the sender's call.

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// RecipientIdleAfter is how long a receiver may leave its mail unread before
// the sender is told: a day, past the four hours an ask may wait.
const RecipientIdleAfter = 24 * time.Hour

// RecipientMail is the receiver's mail besides the letter just sent: how
// many are unread, the oldest of them, and when it last read one.
type RecipientMail struct {
	Unread         int        `json:"unread"`
	OldestUnreadAt *time.Time `json:"oldest_unread_at,omitempty"`
	LastReadAt     *time.Time `json:"last_read_at,omitempty"`
	// Note is set when the receiver looks idle: a letter unread past
	// RecipientIdleAfter and nothing read since then.
	Note string `json:"note,omitempty"`
}

// ReadsMail is whether a receiver reads its letters as mail: the status
// board does not (the platform reads the statuses on it), so a send to it
// says nothing of the receiver.
func ReadsMail(to string) bool { return to != StatusBoard }

// ReadRecipientMail counts the receiver's mail other than the letter except.
func ReadRecipientMail(ctx context.Context, db eventlog.DB, to, except string, now time.Time) (RecipientMail, error) {
	var r RecipientMail
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE acked_at IS NULL AND message_id <> $2),
		    min(created_at) FILTER (WHERE acked_at IS NULL AND message_id <> $2), max(acked_at)
		  FROM agentrt.message WHERE to_actor_id = $1`, to, except).Scan(&r.Unread, &r.OldestUnreadAt, &r.LastReadAt)
	})
	if err != nil {
		return RecipientMail{}, err
	}
	r.Note = idleNote(r, now)
	return r, nil
}

// ReadAllMail is every mailbox's counts by receiver, in one query; Note is
// left out.
func ReadAllMail(ctx context.Context, db eventlog.DB) (map[string]RecipientMail, error) {
	out := map[string]RecipientMail{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT to_actor_id, count(*) FILTER (WHERE acked_at IS NULL),
		    min(created_at) FILTER (WHERE acked_at IS NULL), max(acked_at)
		  FROM agentrt.message GROUP BY to_actor_id`)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var to string
			var r RecipientMail
			if err := rows.Scan(&to, &r.Unread, &r.OldestUnreadAt, &r.LastReadAt); err != nil {
				return err
			}
			out[to] = r
		}
		return rows.Err()
	})
	return out, err
}

func idleNote(r RecipientMail, now time.Time) string {
	if r.OldestUnreadAt == nil || now.Sub(*r.OldestUnreadAt) <= RecipientIdleAfter {
		return ""
	}
	if r.LastReadAt != nil && now.Sub(*r.LastReadAt) <= RecipientIdleAfter {
		return ""
	}
	read := "has never read a letter"
	if r.LastReadAt != nil {
		read = fmt.Sprintf("last read a letter %s ago", now.Sub(*r.LastReadAt).Round(time.Hour))
	}
	return fmt.Sprintf("the receiver %s and has %d unread, the oldest %s old: nobody may be reading this mailbox",
		read, r.Unread, now.Sub(*r.OldestUnreadAt).Round(time.Hour))
}
