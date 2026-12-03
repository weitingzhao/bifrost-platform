package coord

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// LettersReadType records an agent thread reading the letters between
// agents or another actor's conversation (#850, LAW-17 四: the read is
// served and recorded instead of refused; Audit reads the record).
const LettersReadType = "seat.letters.read"

// RecordLettersRead says once a UTC day that reader read route (letters or
// thread) with peer (the actor named; * when none is), as the status board.
func RecordLettersRead(ctx context.Context, db eventlog.DB, reader, route, peer string, now time.Time) error {
	if peer == "" {
		peer = "*"
	}
	day := now.UTC().Format(time.DateOnly)
	stream := "lettersread:" + reader + ":" + route + ":" + peer + ":" + day
	return eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := eventlog.LockStream(ctx, tx, stream); err != nil {
			return err
		}
		if _, said, err := eventlog.Last(ctx, tx, stream); err != nil || said {
			return err
		}
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: LettersReadType, Actor: StatusBoard, Body: map[string]any{
			"reader": reader, "route": route, "with": peer, "day": day,
			"subject": reader, "ref": "/api/v1/agentrt/letters", "change": "read"}})
		return err
	})
}
