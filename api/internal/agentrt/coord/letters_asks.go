package coord

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// AsksTo is how a seat answers the letters that ask it something: the asks
// and help letters (kind ask, which a typed ask or decide is stored as, or
// help) sent to any of its threads since a time, how many got a letter back
// from one of its threads to their sender, and the median wait to that
// letter. A letter back counts whatever its kind (the rule seat.ask.overdue
// uses), so an answer sent as a note still answers.
type AsksTo struct {
	To      string    `json:"to"`
	Threads []string  `json:"threads"`
	Since   time.Time `json:"since"`
	Asked   int       `json:"asked"`
	// ByKind counts the asks by stored kind (ask, help).
	ByKind map[string]int `json:"by_kind"`
	// ByFrom counts the asks by the sender's line: the roster domain of the
	// sending thread (or of the seat it sat before, by succession), owner
	// for the Owner, unknown when the roster seats it nowhere; its values
	// sum to Asked (letter m_01M99ZPXM3B8: who asks the station, by line).
	ByFrom     map[string]int `json:"by_from"`
	Answered   int            `json:"answered"`
	Unanswered int            `json:"unanswered"`
	// ReplyMedianSeconds is the median from an answered ask's sending to the
	// first letter back; null when none was answered.
	ReplyMedianSeconds *int64 `json:"reply_median_seconds"`
	// OpenOldestSeconds is how long the oldest unanswered ask has waited at
	// the read; null when none is open.
	OpenOldestSeconds *int64 `json:"open_oldest_seconds"`
}

// ThreadsOf are the threads a seat's mail went to: roster:<seat> resolves
// to the thread that sits it now, and the threads it moved away from count
// as the same seat; any other actor is itself and its predecessors.
func (r Roster) ThreadsOf(to string) ([]string, error) {
	cur, err := r.ResolveAddress(to)
	if err != nil {
		return nil, err
	}
	cur = r.Successors.Of(cur)
	return append([]string{cur}, r.Successors.Predecessors(cur)...), nil
}

// LineUnknown is the line of a sender the roster seats nowhere.
const LineUnknown = "unknown"

// LineOf is the line a letter's sender speaks for: owner for the Owner, the
// first domain of the seat its thread sits (or sat, before a succession),
// LineUnknown otherwise. The rule domain_edge_letters uses.
func (r Roster) LineOf(from string) string {
	if from == "owner" {
		return "owner"
	}
	if ds := r.Seats[r.Successors.Of(from)]; len(ds) > 0 && ds[0] != "" {
		return ds[0]
	}
	return LineUnknown
}

// ReadAsksTo reads the asks to threads since (at most LetterWindow back),
// letters among the threads themselves left out; lineOf names each
// sender's line for ByFrom (nil: all unknown).
func ReadAsksTo(ctx context.Context, db eventlog.DB, to string, threads []string, since, now time.Time, lineOf func(string) string) (AsksTo, error) {
	out := AsksTo{To: to, Threads: threads, Since: since.UTC(), ByKind: map[string]int{}, ByFrom: map[string]int{}}
	if since.Before(now.Add(-LetterWindow)) {
		return out, eventlog.Invalid("since is at most a week back")
	}
	var waits []float64
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		out.Asked, out.Answered, out.Unanswered, waits, out.OpenOldestSeconds = 0, 0, 0, nil, nil
		clear(out.ByKind)
		clear(out.ByFrom)
		rows, err := tx.Query(ctx, `SELECT m.message_kind, m.from_actor_id, m.created_at,
		    (SELECT min(r.created_at) FROM agentrt.message r
		      WHERE r.from_actor_id = ANY($2) AND r.to_actor_id = m.from_actor_id AND r.created_at > m.created_at)
		  FROM agentrt.message m
		  WHERE m.created_at >= $1 AND m.to_actor_id = ANY($2) AND m.message_kind IN ('ask', 'help')
		    AND NOT (m.from_actor_id = ANY($2))`, since, threads)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var kind, from string
			var at time.Time
			var back *time.Time
			if err := rows.Scan(&kind, &from, &at, &back); err != nil {
				return err
			}
			out.Asked++
			out.ByKind[kind]++
			line := LineUnknown
			if lineOf != nil {
				line = lineOf(from)
			}
			out.ByFrom[line]++
			if back != nil {
				out.Answered++
				waits = append(waits, back.Sub(at).Seconds())
				continue
			}
			out.Unanswered++
			if w := int64(now.Sub(at) / time.Second); out.OpenOldestSeconds == nil || w > *out.OpenOldestSeconds {
				out.OpenOldestSeconds = &w
			}
		}
		return rows.Err()
	})
	if err != nil {
		return out, err
	}
	if len(waits) > 0 {
		m := int64(median(waits))
		out.ReplyMedianSeconds = &m
	}
	return out, nil
}
