package coord

// What a seat's direct reports last reported: for each report, the newest
// status letter (to the status board) and the newest hand-over (type
// deliver), within TeamWindow. Only the envelope's type, summary, receiver
// and time are given, never the text: a summary is public already (its head
// goes on the event ledger as message_posted), so this read crosses no
// reader's wall on letters (coord.letters-read).

import (
	"context"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
)

// TeamWindow is how far back a report's letters are read.
const TeamWindow = 7 * 24 * time.Hour

// teamScan bounds the letters read per call.
const teamScan = 2000

// Reported is one letter of a report, without its text.
type Reported struct {
	ID      string    `json:"message_id"`
	To      string    `json:"to"`
	Type    string    `json:"type"`
	Summary string    `json:"summary"`
	At      time.Time `json:"at"`
}

// TeamReport is what one report last said.
type TeamReport struct {
	Seat    string    `json:"seat"`
	Thread  string    `json:"thread,omitempty"`
	Status  *Reported `json:"status"`
	Deliver *Reported `json:"deliver"`
}

// ReadTeam fills each report's newest status and deliver letter, sent by
// its thread since now-TeamWindow.
func ReadTeam(ctx context.Context, db eventlog.DB, reports []TeamReport, now time.Time) error {
	var threads []string
	at := map[string][]int{}
	for i, r := range reports {
		if r.Thread != "" {
			if _, ok := at[r.Thread]; !ok {
				threads = append(threads, r.Thread)
			}
			at[r.Thread] = append(at[r.Thread], i)
		}
	}
	if len(threads) == 0 {
		return nil
	}
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT m.message_id, m.from_actor_id, m.to_actor_id, b.body, m.created_at
		  FROM agentrt.message m JOIN agentrt.artifact_blob b ON b.artifact_id = m.body_artifact_id
		  WHERE m.created_at >= $1 AND m.from_actor_id = ANY($2)
		  ORDER BY m.created_at DESC, m.message_id DESC LIMIT $3`, now.Add(-TeamWindow), threads, teamScan)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var id, from, to string
			var body []byte
			var sent time.Time
			if err := rows.Scan(&id, &from, &to, &body, &sent); err != nil {
				return err
			}
			l := Letter{}
			fillLetter(&l, body)
			typ := l.Type
			if to == StatusBoard && typ == "" {
				typ = "status"
			}
			if typ != "status" && typ != "deliver" {
				continue
			}
			got := &Reported{ID: id, To: to, Type: typ, Summary: notice.Redact(l.Summary), At: sent.UTC()}
			for _, i := range at[from] {
				if typ == "status" && reports[i].Status == nil {
					reports[i].Status = got
				}
				if typ == "deliver" && reports[i].Deliver == nil {
					reports[i].Deliver = got
				}
			}
		}
		return rows.Err()
	})
}

// Team lists the seats that report to the seat (by id or name), each with
// the thread mail to it goes to, in seat order.
func (r Roster) Team(seat string) (string, []TeamReport, error) {
	if len(r.ReportsTo) == 0 {
		return "", nil, eventlog.Invalid("the reporting lines are not read yet")
	}
	id := r.SeatIDs[seat]
	if id == "" {
		return "", nil, eventlog.Invalid("%q: no seat with that id or name", seat)
	}
	var seats []string
	for s, up := range r.ReportsTo {
		if up == id {
			seats = append(seats, s)
		}
	}
	sortStrings(seats)
	out := make([]TeamReport, 0, len(seats))
	for _, s := range seats {
		out = append(out, TeamReport{Seat: s, Thread: r.Addresses[s]})
	}
	return id, out, nil
}

// ReportingLinesEvery is how long a read of the reporting lines is kept:
// mail to team:<seat> and up reads them on every send.
const ReportingLinesEvery = time.Minute

// ReportingLines keeps the last read of each seat's superior seat id
// (Read, bounded to 5 seconds) for ReportingLinesEvery.
type ReportingLines struct {
	Read func(ctx context.Context) map[string]string
	mu   sync.Mutex
	at   time.Time
	seat map[string]string
}

// Get answers the kept lines, read again when older than ReportingLinesEvery.
func (l *ReportingLines) Get() map[string]string {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.seat != nil && time.Since(l.at) < ReportingLinesEvery {
		return l.seat
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	l.seat, l.at = l.Read(ctx), time.Now()
	return l.seat
}
