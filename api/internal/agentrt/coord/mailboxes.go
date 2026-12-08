package coord

import (
	"context"
	"sort"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Mailboxes is the mail backlog of every mailbox, counts only (no letter
// text or summary), for the Bus block (task m_01M99YTPXRASCJFYA33YVAZWAH).
// The totals are summed here so a block does not sum.
type Mailboxes struct {
	Totals MailTotals `json:"totals"`
	// Boxes are the roster's mailboxes with unread mail, most unread first:
	// a thread a seat moved away from counts to the thread sitting it now.
	Boxes []Mailbox `json:"boxes"`
	// OffRoster sums the mailboxes the roster seats nowhere.
	OffRoster OffRoster `json:"off_roster"`
}

// MailTotals covers every mailbox with unread mail, off the roster too.
type MailTotals struct {
	MailboxesWithUnread int        `json:"mailboxes_with_unread"`
	Unread              int        `json:"unread"`
	OldestUnreadAt      *time.Time `json:"oldest_unread_at"`
}

// Mailbox is one roster mailbox: Seat is the first seat its thread sits
// (null for the Owner and a seat: mailbox), Title the roster's name for it.
type Mailbox struct {
	Actor          string     `json:"actor"`
	Seat           *string    `json:"seat"`
	Title          string     `json:"title"`
	Unread         int        `json:"unread"`
	OldestUnreadAt *time.Time `json:"oldest_unread_at"`
	LastReadAt     *time.Time `json:"last_read_at"`
}

// OffRoster is the mailboxes with unread mail the roster seats nowhere.
type OffRoster struct {
	Mailboxes      int        `json:"mailboxes"`
	Unread         int        `json:"unread"`
	OldestUnreadAt *time.Time `json:"oldest_unread_at"`
}

func earlier(a, b *time.Time) *time.Time {
	if a == nil || (b != nil && b.Before(*a)) {
		return b
	}
	return a
}

func later(a, b *time.Time) *time.Time {
	if a == nil || (b != nil && b.After(*a)) {
		return b
	}
	return a
}

// onRoster is whether a mailbox is the roster's: a seated thread (a
// liaison and a script desk included), the Owner, or a seat's own mailbox.
func (r Roster) onRoster(to string) bool {
	return len(r.ThreadSeats[to]) > 0 || to == "owner" || len(to) > 5 && to[:5] == "seat:"
}

// ReadMailboxes counts the unread letters of every mailbox but the status
// board's (whose statuses the platform reads, not a seat).
func ReadMailboxes(ctx context.Context, db eventlog.DB, r Roster) (Mailboxes, error) {
	type row struct {
		to             string
		unread         int
		oldest, lastRd *time.Time
	}
	var rows []row
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows = nil
		// Unread rows ride message_unacked_idx; the last read of each of
		// those mailboxes is one max over its acked letters.
		q, err := tx.Query(ctx, `WITH u AS (
		    SELECT to_actor_id, count(*) AS n, min(created_at) AS oldest
		      FROM agentrt.message WHERE acked_at IS NULL AND to_actor_id <> $1 GROUP BY to_actor_id)
		  SELECT u.to_actor_id, u.n, u.oldest,
		    (SELECT max(m.acked_at) FROM agentrt.message m WHERE m.to_actor_id = u.to_actor_id AND m.acked_at IS NOT NULL)
		  FROM u`, StatusBoard)
		if err != nil {
			return err
		}
		defer q.Close()
		for q.Next() {
			var x row
			if err := q.Scan(&x.to, &x.unread, &x.oldest, &x.lastRd); err != nil {
				return err
			}
			rows = append(rows, x)
		}
		return q.Err()
	})
	out := Mailboxes{Boxes: []Mailbox{}}
	if err != nil {
		return out, err
	}
	boxes := map[string]*Mailbox{}
	for _, x := range rows {
		out.Totals.MailboxesWithUnread++
		out.Totals.Unread += x.unread
		out.Totals.OldestUnreadAt = earlier(out.Totals.OldestUnreadAt, x.oldest)
		to := r.Successors.Of(x.to)
		if !r.onRoster(to) {
			out.OffRoster.Mailboxes++
			out.OffRoster.Unread += x.unread
			out.OffRoster.OldestUnreadAt = earlier(out.OffRoster.OldestUnreadAt, x.oldest)
			continue
		}
		b := boxes[to]
		if b == nil {
			b = &Mailbox{Actor: to, Title: to}
			if seats := r.ThreadSeats[to]; len(seats) > 0 {
				seat := seats[0]
				b.Seat, b.Title = &seat, seat
				if t := r.SeatTitles[seat]; t != "" {
					b.Title = t
				}
			} else if to == "owner" {
				b.Title = "Owner"
			}
			boxes[to] = b
		}
		b.Unread += x.unread
		b.OldestUnreadAt = earlier(b.OldestUnreadAt, x.oldest)
		b.LastReadAt = later(b.LastReadAt, x.lastRd)
	}
	for _, b := range boxes {
		out.Boxes = append(out.Boxes, *b)
	}
	sort.Slice(out.Boxes, func(i, j int) bool {
		if out.Boxes[i].Unread != out.Boxes[j].Unread {
			return out.Boxes[i].Unread > out.Boxes[j].Unread
		}
		return out.Boxes[i].Actor < out.Boxes[j].Actor
	})
	return out, nil
}
