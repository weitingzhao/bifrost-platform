package coord

// The letters between agents as the Owner reads them on Ops: who wrote to
// whom, the envelope's type and summary, the text, and for an ask whether a
// letter came back and when. The text is stored as it was sent; what this
// read gives is passed through notice.Redact first (keys, bearer and basic
// credentials, JWTs, cloud and forge tokens, password-like assignments,
// passwords in URLs), so a secret written into a letter does not reach a
// page. Account contents have no fixed shape and are not caught.

import (
	"context"
	"encoding/json"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	writer "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
)

// LetterFilter narrows the letters read: since (at most a week back), one
// actor on either side, and how many (1 to 500, newest kept).
type LetterFilter struct {
	Since time.Time
	Actor string
	// Kind keeps one kind (ask, answer, help, handover, note) or envelope type.
	Kind  string
	Limit int
	// Unanswered keeps the asks no letter came back for, read in the
	// database: an ask (kind ask) with no later letter from its receiver to
	// its sender, the rule seat.ask.overdue uses.
	Unanswered bool
	// About keeps the letters whose envelope's about names this id.
	About string
}

// Letter is one letter as the Ops page shows it.
type Letter struct {
	ID      string     `json:"message_id"`
	From    string     `json:"from"`
	To      string     `json:"to"`
	Kind    string     `json:"kind"`
	Type    string     `json:"type,omitempty"`
	Summary string     `json:"summary,omitempty"`
	Text    string     `json:"text"`
	ReplyTo string     `json:"reply_to,omitempty"`
	About   []string   `json:"about,omitempty"`
	At      time.Time  `json:"at"`
	ReadAt  *time.Time `json:"read_at"`
	// AnsweredAt is the first answer: a letter naming this one in reply_to,
	// or, for an ask, the first later letter back from its receiver to its
	// sender (the rule seat.ask.overdue uses); null when none came.
	AnsweredAt *time.Time `json:"answered_at"`
	// WaitedSeconds is, for an ask (kind ask, or envelope type ask or decide),
	// from its sending to its answer, or, unanswered, to this read (the
	// answer's read_at), not to the receiver's read; null for other letters.
	WaitedSeconds *int64 `json:"waited_seconds"`
	// Redacted is whether the text or summary had something masked.
	Redacted bool `json:"redacted,omitempty"`
}

// LetterWindow is how far back a read of letters may go.
const LetterWindow = 7 * 24 * time.Hour

// ReadAllLetters reads the letters between actors (the status board's
// statuses left out), newest last.
func ReadAllLetters(ctx context.Context, db eventlog.DB, f LetterFilter, now time.Time) ([]Letter, error) {
	switch {
	case f.Since.IsZero():
		f.Since = now.Add(-24 * time.Hour)
	case f.Since.Before(now.Add(-LetterWindow)):
		return nil, eventlog.Invalid("since is at most a week back")
	}
	if f.Actor != "" && writer.KindOf(f.Actor) == "" {
		return nil, eventlog.Invalid("%q is not an actor name", f.Actor)
	}
	if f.Limit <= 0 || f.Limit > 500 {
		f.Limit = 200
	}
	// kind and about are read from the body, after the database: read
	// more than the limit then, and keep the newest limit that pass.
	rows := f.Limit
	if f.Kind != "" || f.About != "" {
		rows = filteredLetterRows
	}
	var out []Letter
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		out = nil
		rows, err := tx.Query(ctx, `SELECT * FROM (SELECT m.message_id, m.from_actor_id, m.to_actor_id, m.message_kind, b.body,
		    m.created_at, m.acked_at,
		    CASE WHEN m.message_kind = 'ask' THEN (SELECT min(r.created_at) FROM agentrt.message r
		      WHERE r.from_actor_id = m.to_actor_id AND r.to_actor_id = m.from_actor_id AND r.created_at > m.created_at) END
		  FROM agentrt.message m JOIN agentrt.artifact_blob b ON b.artifact_id = m.body_artifact_id
		  WHERE m.created_at >= $1 AND m.to_actor_id <> $2 AND ($3 = '' OR m.from_actor_id = $3 OR m.to_actor_id = $3)
		    AND (NOT $5 OR (m.message_kind = 'ask' AND m.from_actor_id <> $2 AND NOT EXISTS (SELECT 1 FROM agentrt.message r
		      WHERE r.from_actor_id = m.to_actor_id AND r.to_actor_id = m.from_actor_id AND r.created_at > m.created_at)))
		  ORDER BY m.created_at DESC, m.message_id DESC LIMIT $4) x ORDER BY 6, 1`, f.Since, StatusBoard, f.Actor, rows, f.Unanswered)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var l Letter
			var body []byte
			if err := rows.Scan(&l.ID, &l.From, &l.To, &l.Kind, &body, &l.At, &l.ReadAt, &l.AnsweredAt); err != nil {
				return err
			}
			fillLetter(&l, body)
			if f.Kind != "" && l.Kind != f.Kind && l.Type != f.Kind {
				continue
			}
			if f.About != "" && !slices.Contains(l.About, f.About) {
				continue
			}
			out = append(out, l)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	if len(out) > f.Limit {
		out = out[len(out)-f.Limit:]
	}
	linkAnswers(out, now)
	return out, nil
}

// filteredLetterRows is how many letters a read filtered by kind or about
// takes from the database before filtering: a week holds about 6,500.
const filteredLetterRows = 10000

// linkAnswers takes a reply_to answer when it came sooner, and sets the
// asks' waits.
func linkAnswers(ls []Letter, now time.Time) {
	first := map[string]time.Time{}
	for _, l := range ls {
		if l.ReplyTo != "" {
			if t, ok := first[l.ReplyTo]; !ok || l.At.Before(t) {
				first[l.ReplyTo] = l.At
			}
		}
	}
	for i := range ls {
		l := &ls[i]
		if t, ok := first[l.ID]; ok && (l.AnsweredAt == nil || t.Before(*l.AnsweredAt)) {
			l.AnsweredAt = &t
		}
		if l.Kind == "ask" || l.Type == "ask" || l.Type == "decide" {
			end := now
			if l.AnsweredAt != nil {
				end = *l.AnsweredAt
			}
			w := int64(end.Sub(l.At) / time.Second)
			l.WaitedSeconds = &w
		}
	}
}

// fillLetter takes the envelope's fields when the body is a v1 envelope, the
// whole body as its text otherwise, and masks secrets in what it shows.
func fillLetter(l *Letter, body []byte) {
	var env struct {
		Version int      `json:"v"`
		Type    string   `json:"type"`
		Summary string   `json:"summary"`
		Text    string   `json:"text"`
		ReplyTo string   `json:"reply_to"`
		About   []string `json:"about"`
	}
	text := string(body)
	if json.Unmarshal(body, &env) == nil && env.Version == 1 && env.Type != "" {
		l.Type, l.Summary, text, l.About = env.Type, env.Summary, env.Text, env.About
		if envelopeMessageID.MatchString(env.ReplyTo) {
			l.ReplyTo = env.ReplyTo
		}
	}
	l.Text = notice.Redact(text)
	summary := notice.Redact(l.Summary)
	l.Redacted = l.Text != text || summary != l.Summary
	l.Summary = summary
}

// Leaks says whether a letter's text would be masked on Ops: the answer to
// a send warns its sender, who should not write a secret into a letter.
func Leaks(body []byte) bool {
	l := Letter{}
	fillLetter(&l, body)
	return l.Redacted
}
