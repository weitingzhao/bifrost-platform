package coord

import (
	"context"
	"log/slog"
	"sort"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// A thread whose doorbell is not up hears nothing: letters to it wait unread
// while it shows no sign of life, and a wake to it is one more letter it does
// not read (12-05 12:55 to 14:57 CT, eighteen letters to the metrics line
// waited two hours). The hint a session gets when it acts (infra 2fe38a41)
// does not reach one that does not act. The mail watch says such a thread to
// the thread that opened it, which can reach the session through the
// desktop app; a thread no one opened is said to the coordinator.

// MailUnheardType is the registered event (bus/registry rocket.yaml).
const MailUnheardType = "seat.mail.unheard"

// MailUnheardAfter is how long the oldest unread letter must have waited,
// and how long its thread must have shown no sign of life, before the thread
// is said unheard.
const MailUnheardAfter = 30 * time.Minute

// mailUnheardWithin bounds the letters read: a thread silent longer than
// this with letters waiting was closed, not deaf.
const mailUnheardWithin = 24 * time.Hour

// mailUnheardEvery is the least time between two words about one thread.
const mailUnheardEvery = time.Hour

// The event's change: whom it is said to.
const (
	MailUnheardToOpener = "opener"
	MailUnheardNoOpener = "no_opener"
)

// Pending is a thread's unread letters: how many, and when the oldest came.
type Pending struct {
	Count  int
	Oldest time.Time
}

// Unheard is a thread with letters waiting and no sign of life since the
// oldest came.
type Unheard struct {
	Thread         string     `json:"thread"`
	Opener         string     `json:"opener,omitempty"`
	Unread         int        `json:"unread"`
	OldestAt       time.Time  `json:"oldest_at"`
	WaitingMinutes int64      `json:"waiting_minutes"`
	LastSign       *time.Time `json:"last_sign,omitempty"`
	// Busy is a thread that has shown a sign of life within
	// MailUnheardAfter, yet not read its letters: its doorbell rings only
	// when its foreground call ends (a long wait on a landing or the window;
	// 12-05, Design's mailbox unread about 50 minutes, letter m_01M941K66N).
	// A wake would not get in either, so it is listed, not said. A sign older
	// than that is not busy: on 12-05 a thread 942 minutes silent read busy
	// for a sign after its oldest letter (letter m_01M94381YY).
	Busy bool `json:"busy,omitempty"`
}

// UnheardOf judges each thread's unread letters at now against its newest
// sign of life (last; see ActivityOf): a thread is unheard when its oldest
// unread letter has waited MailUnheardAfter and the thread has shown no sign
// within MailUnheardAfter; one with a sign that recent is listed Busy.
// openers names each side session's opener.
func UnheardOf(unread map[string]Pending, last map[string]time.Time, openers map[string]string, now time.Time) []Unheard {
	var out []Unheard
	for th, p := range unread {
		if p.Count == 0 || now.Sub(p.Oldest) < MailUnheardAfter {
			continue
		}
		u := Unheard{Thread: th, Opener: openers[th], Unread: p.Count, OldestAt: p.Oldest.UTC(), WaitingMinutes: int64(now.Sub(p.Oldest) / time.Minute)}
		if at, ok := last[th]; ok {
			u.Busy = now.Sub(at) < MailUnheardAfter
			at = at.UTC()
			u.LastSign = &at
		}
		if u.Opener == th {
			u.Opener = ""
		}
		out = append(out, u)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Thread < out[j].Thread })
	return out
}

// readPending is the unread letters to threads that came since, by the
// thread that sits the addressee's seat now.
func readPending(ctx context.Context, tx pgx.Tx, since time.Time, succ Successors) (map[string]Pending, error) {
	rows, err := tx.Query(ctx, `SELECT to_actor_id, count(*), min(created_at) FROM agentrt.message
	  WHERE acked_at IS NULL AND created_at >= $1 AND to_actor_id LIKE 'thread:%' GROUP BY to_actor_id`, since)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]Pending{}
	for rows.Next() {
		var to string
		var n int
		var oldest time.Time
		if err := rows.Scan(&to, &n, &oldest); err != nil {
			return nil, err
		}
		th := succ.Of(to)
		p := out[th]
		p.Count += n
		if p.Oldest.IsZero() || oldest.Before(p.Oldest) {
			p.Oldest = oldest
		}
		out[th] = p
	}
	return out, rows.Err()
}

// ReadUnheard is the threads with letters waiting unheard at now, each with
// its opener when the thread list names one; read is false when no sign of
// life could be read (nothing is then judged).
func ReadUnheard(ctx context.Context, db eventlog.DB, sides Sides, activity Activity, succ Successors, now time.Time) ([]Unheard, bool, error) {
	if activity == nil {
		return nil, false, nil
	}
	var pending map[string]Pending
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		pending, err = readPending(ctx, tx, now.Add(-mailUnheardWithin), succ)
		return err
	}); err != nil {
		return nil, true, err
	}
	if len(pending) == 0 {
		return nil, true, nil
	}
	threads := make([]string, 0, len(pending))
	for th := range pending {
		threads = append(threads, th)
	}
	sort.Strings(threads)
	last, read := activity(ctx, threads)
	if !read {
		return nil, false, nil
	}
	openers := map[string]string{}
	if sides != nil {
		if ss, ok := sides(ctx, now.Add(-TeamSidesWithin)); ok {
			for _, s := range ss {
				if s.Thread != "" && s.OpenedBy != "" {
					openers[succ.Of(threadName(s.Thread))] = succ.Of(threadName(s.OpenedBy))
				}
			}
		}
	}
	return UnheardOf(pending, last, openers, now), true, nil
}

// MailUnheardBody is the event body: its subject is the opener, whom the
// subscription table wakes, or the thread itself when no one opened it (the
// table then wakes the coordinator).
func MailUnheardBody(u Unheard) map[string]any {
	b := map[string]any{"thread": u.Thread, "unread": strconv.Itoa(u.Unread), "oldest_at": u.OldestAt.UTC().Format(time.RFC3339),
		"waiting_minutes": strconv.FormatInt(u.WaitingMinutes, 10), "subject": u.Thread, "ref": "/api/v1/agentrt/team-idle",
		"change": MailUnheardNoOpener}
	if u.Opener != "" {
		b["opener"], b["subject"], b["change"] = u.Opener, u.Opener, MailUnheardToOpener
	}
	if u.LastSign != nil {
		b["last_sign"] = u.LastSign.UTC().Format(time.RFC3339)
	}
	return b
}

// FlagUnheardMail writes seat.mail.unheard for each unheard thread not Busy, once per
// oldest unread letter and at most once an hour per thread, as the
// controller; it returns how many it wrote. A thread in ended sat only seats
// the roster has ended and is not said: its session is gone and nobody will
// read it (12-08, temporary seat ui-pm-r6 ended in the roster still rang the
// coordinator twice, letter m_01M9AJFQDBS8VPRPKKBWAEXR4T).
func FlagUnheardMail(ctx context.Context, db eventlog.DB, sides Sides, activity Activity, succ Successors, ended map[string]bool, now time.Time) (int, error) {
	unheard, read, err := ReadUnheard(ctx, db, sides, activity, succ, now)
	if err != nil || !read || len(unheard) == 0 {
		return 0, err
	}
	n := 0
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		n = 0
		for _, u := range unheard {
			if u.Busy || ended[u.Thread] {
				continue
			}
			stream := "mailunheard:" + u.Thread
			if err := eventlog.LockStream(ctx, tx, stream); err != nil {
				return err
			}
			body := MailUnheardBody(u)
			last, said, err := eventlog.Last(ctx, tx, stream)
			if err != nil {
				return err
			}
			if said && (now.Sub(last.At) < mailUnheardEvery || last.Body["oldest_at"] == body["oldest_at"]) {
				continue
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: MailUnheardType, Actor: StatusBoard, Body: body}); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// flagUnheardMail is the team watch's tick of the mail watch.
func flagUnheardMail(ctx context.Context, db eventlog.DB, sides Sides, activity Activity, succ Successors, ended map[string]bool) {
	if n, err := FlagUnheardMail(ctx, db, sides, activity, succ, ended, time.Now()); err != nil {
		slog.Warn("bus mail watch: not read", "error", err)
	} else if n > 0 {
		slog.Info("bus mail watch: threads said unheard", "count", n)
	}
}
