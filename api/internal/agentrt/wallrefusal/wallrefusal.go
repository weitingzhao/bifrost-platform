// Package wallrefusal keeps one record each time a wall refuses a request
// whose refusal leaves no other record: which wall, whose request, and what
// was refused (LAW-1 五 5). The value review reads these to tell a wall that
// really stopped something from one that only got in the way (LAW-17 三、四).
package wallrefusal

import (
	"context"
	"log/slog"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// EventType is the record's type, on the stream wall:<wall id>.
const EventType = "wall_refused"

// maxDetail bounds what a record keeps of the refused request.
const maxDetail = 300

// Recorder writes the records; the zero value, or a DB that gives nil (the
// runtime not wired yet), writes none.
type Recorder struct {
	DB func() eventlog.DB
}

// Refused records that wall refused actor's request; detail says what was
// asked. Writing never fails the caller: the refusal stands either way, and
// a record that could not be written is logged.
func (r Recorder) Refused(ctx context.Context, wall, actor, detail string) {
	if r.DB == nil {
		return
	}
	db := r.DB()
	if db == nil {
		return
	}
	wall, actor = strings.TrimSpace(wall), strings.TrimSpace(actor)
	if actor == "" {
		actor = "unknown"
	}
	body := map[string]any{"wall": wall}
	if d := clip(strings.TrimSpace(detail)); d != "" {
		body["detail"] = d
	}
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 5*time.Second)
	defer cancel()
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "wall:" + wall, Type: EventType, Actor: actor, Body: body})
		return err
	})
	if err != nil {
		slog.Warn("wallrefusal: record not written", "wall", wall, "actor", actor, "err", err)
	}
}

func clip(s string) string {
	if len(s) <= maxDetail {
		return s
	}
	cut := maxDetail
	for cut > 0 && (s[cut]&0xC0) == 0x80 {
		cut--
	}
	return s[:cut]
}

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{EventType},
		Bodies: map[string][]eventlog.Field{EventType: {
			{Name: "wall", Kind: eventlog.Str},
			{Name: "detail", Kind: eventlog.Str, Optional: true},
		}},
	})
}
