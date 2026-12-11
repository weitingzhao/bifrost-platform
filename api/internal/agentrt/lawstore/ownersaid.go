package lawstore

import (
	"context"
	"fmt"
	"regexp"
	"sort"
	"time"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// lands: LAW-1.4 kind: do
// lands: LAW-20.1 kind: do
// What the Owner says in the threads, collected automatically (ISSUE-104). A
// session
// hook reads his own messages from the transcript and posts them; each is
// recorded once, as owner_said on owner-said:<transcript>, so the legislation
// line can classify them and count, round by round, whether the same pain
// comes back (LAW-1 四, and the standards that waited on the Owner's
// complaints being recorded in the system). The text is his, kept in the platform's database, never in a
// repository.

// OwnerSaidMax is the most of one message kept; a longer one is cut there and
// marked truncated.
const OwnerSaidMax = 16 * 1024

// OwnerSaid is one message of the Owner's.
type OwnerSaid struct {
	// MessageID is the transcript record's uuid, the key a message is
	// recorded once by.
	MessageID string `json:"message_id"`
	// Transcript is the session's transcript id (the CLI session id).
	Transcript string `json:"transcript"`
	// Thread is the desktop thread id (local_…), when the hook knows it.
	Thread string `json:"thread,omitempty"`
	Host   string `json:"host,omitempty"`
	// Harness is the agent program the Owner typed into (claude, codex, …),
	// so the words of every harness are counted (LAW-18). Empty means claude:
	// the Claude hook leaves it out.
	Harness string    `json:"harness,omitempty"`
	SaidAt  time.Time `json:"said_at"`
	Text    string    `json:"text"`
	// Truncated is set when Text was cut at OwnerSaidMax.
	Truncated bool `json:"truncated,omitempty"`
}

var (
	ownerSaidID    = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	ownerSaidHost  = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
	ownerSaidLocal = regexp.MustCompile(`^local_[0-9a-f-]{8,64}$`)
	ownerSaidHarn  = regexp.MustCompile(`^[a-z][a-z0-9-]{1,31}$`)
)

// OwnerSaidStream is a transcript's stream of the Owner's messages.
func OwnerSaidStream(transcript string) string { return "owner-said:" + transcript }

func checkOwnerSaid(m *OwnerSaid) error {
	switch {
	case !ownerSaidID.MatchString(m.MessageID):
		return eventlog.Invalid("message_id is a transcript record's uuid")
	case !ownerSaidID.MatchString(m.Transcript):
		return eventlog.Invalid("transcript is a session id (uuid)")
	case m.Thread != "" && !ownerSaidLocal.MatchString(m.Thread):
		return eventlog.Invalid("thread is a local_… id")
	case m.Host != "" && !ownerSaidHost.MatchString(m.Host):
		return eventlog.Invalid("host is a short name")
	case m.Harness != "" && !ownerSaidHarn.MatchString(m.Harness):
		return eventlog.Invalid("harness is a short lower-case name (claude, codex)")
	case m.SaidAt.IsZero():
		return eventlog.Invalid("said_at is required")
	case m.Text == "" || !utf8.ValidString(m.Text):
		return eventlog.Invalid("text is the message, UTF-8")
	}
	if len(m.Text) > OwnerSaidMax {
		cut := OwnerSaidMax
		for cut > 0 && !utf8.RuneStart(m.Text[cut]) {
			cut--
		}
		m.Text, m.Truncated = m.Text[:cut], true
	}
	return nil
}

// RecordOwnerSaid records each message not yet recorded and says how many it
// added; a message already recorded (by its message_id) is skipped, so the
// hook may post the same message again.
func RecordOwnerSaid(ctx context.Context, db eventlog.DB, actor string, msgs []OwnerSaid) (int, error) {
	if len(msgs) == 0 || len(msgs) > 200 {
		return 0, eventlog.Invalid("1 to 200 messages a call")
	}
	for i := range msgs {
		if err := checkOwnerSaid(&msgs[i]); err != nil {
			return 0, fmt.Errorf("message %d: %w", i, err)
		}
	}
	added := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		added = 0
		for _, m := range msgs {
			have, err := eventlog.HasBody(ctx, tx, "owner_said", "", map[string]any{"message_id": m.MessageID})
			if err != nil {
				return err
			}
			if have {
				continue
			}
			body := map[string]any{"message_id": m.MessageID, "transcript": m.Transcript,
				"said_at": m.SaidAt.UTC().Format(time.RFC3339Nano), "text": m.Text}
			if m.Thread != "" {
				body["thread"] = m.Thread
			}
			if m.Host != "" {
				body["host"] = m.Host
			}
			if m.Harness != "" {
				body["harness"] = m.Harness
			}
			if m.Truncated {
				body["truncated"] = true
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: OwnerSaidStream(m.Transcript), Type: "owner_said", Actor: actor, Body: body}); err != nil {
				return err
			}
			added++
		}
		return nil
	})
	return added, err
}

// OwnerSaidSince lists the messages said at or after since, oldest first, at
// most limit (1 to 1000); past limit it keeps the oldest, so a reader pages on
// by since. A message is recorded after it is said, so the events recorded
// from since on hold every one said from since on.
func OwnerSaidSince(ctx context.Context, db eventlog.DB, since time.Time, limit int) ([]OwnerSaid, error) {
	return ownerSaid(ctx, db, since, limit, false)
}

// OwnerSaidLatest is OwnerSaidSince keeping the newest past limit, still
// oldest first: what a page showing what he said last reads (1-plan/I34).
func OwnerSaidLatest(ctx context.Context, db eventlog.DB, since time.Time, limit int) ([]OwnerSaid, error) {
	return ownerSaid(ctx, db, since, limit, true)
}

// OwnerSaidTimes answers when each of the messages named was said, for the
// ones said since a time (the first record of a message wins): the read that
// needs only times by id, so the words themselves are not carried.
func OwnerSaidTimes(ctx context.Context, db eventlog.DB, since time.Time, ids []string) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	if len(ids) == 0 {
		return out, nil
	}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		pairs, err := eventlog.OfTypeFields(ctx, tx, "owner_said", since, time.Now().Add(time.Hour), "message_id", "said_at", ids)
		if err != nil {
			return err
		}
		for _, p := range pairs {
			at, err := time.Parse(time.RFC3339Nano, p[1])
			if err != nil || at.Before(since) {
				continue
			}
			if _, seen := out[p[0]]; !seen {
				out[p[0]] = at
			}
		}
		return nil
	})
	return out, err
}

func ownerSaid(ctx context.Context, db eventlog.DB, since time.Time, limit int, newest bool) ([]OwnerSaid, error) {
	if limit < 1 || limit > 1000 {
		limit = 1000
	}
	var out []OwnerSaid
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := eventlog.OfType(ctx, tx, "owner_said", since, time.Now().Add(time.Hour))
		if err != nil {
			return err
		}
		for _, r := range rows {
			s := func(k string) string { v, _ := r.Body[k].(string); return v }
			at, err := time.Parse(time.RFC3339Nano, s("said_at"))
			if err != nil || at.Before(since) {
				continue
			}
			tr, _ := r.Body["truncated"].(bool)
			out = append(out, OwnerSaid{MessageID: s("message_id"), Transcript: s("transcript"), Thread: s("thread"), Host: s("host"),
				Harness: s("harness"), SaidAt: at, Text: s("text"), Truncated: tr})
		}
		return nil
	})
	sort.SliceStable(out, func(i, j int) bool { return out[i].SaidAt.Before(out[j].SaidAt) })
	if len(out) > limit {
		if newest {
			out = out[len(out)-limit:]
		} else {
			out = out[:limit]
		}
	}
	return out, err
}

// lands: LAW-6.5 kind: answer
// OwnerPresence says whether the Owner has gone to sleep: his latest message is
// a short going-to-bed line (去睡了, 晚安, good night), and nothing said after
// it. Any later message, whatever it says, means he is awake again. Short only:
// a long message that mentions sleep is talking about it, not saying it.
type OwnerPresence struct {
	Asleep    bool       `json:"asleep"`
	Since     *time.Time `json:"since,omitempty"`
	MessageID string     `json:"message_id,omitempty"`
}

var ownerSleep = regexp.MustCompile(`(?i)(去|要|先|我)?睡(觉)?了|晚安|good ?night`)

const ownerSleepMaxRunes = 30

// OwnerPresenceSince is OwnerPresence over every message said from since on,
// with no limit: OwnerSaidSince keeps the oldest when it cuts, and presence
// turns on the newest.
func OwnerPresenceSince(ctx context.Context, db eventlog.DB, since time.Time) (OwnerPresence, error) {
	var last *OwnerSaid
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := eventlog.OfType(ctx, tx, "owner_said", since, time.Now().Add(time.Hour))
		if err != nil {
			return err
		}
		for _, r := range rows {
			s := func(k string) string { v, _ := r.Body[k].(string); return v }
			at, err := time.Parse(time.RFC3339Nano, s("said_at"))
			if err != nil || at.Before(since) {
				continue
			}
			if last == nil || at.After(last.SaidAt) {
				last = &OwnerSaid{MessageID: s("message_id"), SaidAt: at, Text: s("text")}
			}
		}
		return nil
	})
	if err != nil || last == nil {
		return OwnerPresence{}, err
	}
	return PresenceOf([]OwnerSaid{*last}), nil
}

// PresenceOf reads msgs (any order) for OwnerPresence.
func PresenceOf(msgs []OwnerSaid) OwnerPresence {
	var last *OwnerSaid
	for i := range msgs {
		if last == nil || msgs[i].SaidAt.After(last.SaidAt) {
			last = &msgs[i]
		}
	}
	if last == nil || utf8.RuneCountInString(last.Text) > ownerSleepMaxRunes || !ownerSleep.MatchString(last.Text) {
		return OwnerPresence{}
	}
	at := last.SaidAt
	return OwnerPresence{Asleep: true, Since: &at, MessageID: last.MessageID}
}
