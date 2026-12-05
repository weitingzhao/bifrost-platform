package coord_test

import (
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-02, the Ops page is to show letters between agents with
// their text; the texts are stored as sent, so a secret in one would reach
// the page. The read masks secrets (a plain letter is its control), reads an
// envelope's fields, counts an ask's wait to its answer, and takes a letter
// naming another in reply_to as that one's answer.
func TestReadAllLettersMasksAndLinksAnswersPG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	var ask, leak string
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		var err error
		if ask, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "ask", []byte(`{"v":1,"type":"ask","summary":"may I","text":"ship it?"}`)); err != nil {
			return err
		}
		if leak, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "note", []byte("the db password=hunter2secret is set")); err != nil {
			return err
		}
		_, err = coord.PostMessage(ctx, tx, "owner", a.Actor, "answer", []byte(`{"v":1,"type":"note","summary":"yes","reply_to":"`+ask+`"}`))
		return err
	}))
	ls, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{}, time.Now())
	ok2(t, err)
	by := map[string]coord.Letter{}
	for _, l := range ls {
		by[l.ID] = l
	}
	q := by[ask]
	if q.Type != "ask" || q.Summary != "may I" || q.Text != "ship it?" || q.Redacted || q.AnsweredAt == nil || q.WaitedSeconds == nil {
		t.Fatalf("the ask: %+v", q)
	}
	l := by[leak]
	if !l.Redacted || strings.Contains(l.Text, "hunter2secret") || l.WaitedSeconds != nil {
		t.Fatalf("a letter with a password: %+v", l)
	}
	// 2026-12-02: a decide sent with another kind by a client that is not the MCP still counts its wait.
	var decide string
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		var err error
		decide, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "note", []byte(`{"v":1,"type":"decide","summary":"pick one"}`))
		return err
	}))
	again, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{}, time.Now())
	ok2(t, err)
	for _, x := range again {
		if x.ID == decide && x.WaitedSeconds == nil {
			t.Fatalf("a decide stored as a note has no wait: %+v", x)
		}
	}
	if !coord.Leaks([]byte("token: abcdefgh12345678")) || coord.Leaks([]byte("ship it?")) {
		t.Fatal("Leaks must flag a token and pass a plain text")
	}
	notes, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{Kind: "note"}, time.Now())
	ok2(t, err)
	for _, n := range notes {
		if n.Kind != "note" && n.Type != "note" {
			t.Fatalf("kind note kept %+v", n)
		}
	}
	if _, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{Since: time.Now().Add(-8 * 24 * time.Hour)}, time.Now()); err == nil {
		t.Fatal("a read past a week was taken")
	}
}

// Origin: 2026-12-05, the plan page (10-cockpit/I24) rereads the asks nobody
// answered every 60 seconds and had to pull a week of letters to find them.
// unanswered keeps, before the limit, the asks with no letter back from their
// receiver to their sender; about keeps the letters naming an id. Controls:
// an answered ask, a note, and an ask about another id are left out.
func TestUnansweredAsksAndAboutAreReadInTheDatabasePG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	_, _, err := artifact.UploadArtifact(ctx, pool, actor.Writer{Actor: "thread:local_peer", Token: "fixture"}, "message", "text/plain", []byte("register the peer"))
	ok2(t, err)
	var open, answered string
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		var err error
		if open, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "ask", []byte(`{"v":1,"type":"ask","summary":"open","about":["10-cockpit/I24"]}`)); err != nil {
			return err
		}
		if _, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "ask", []byte(`{"v":1,"type":"ask","summary":"elsewhere","about":["x/I1"]}`)); err != nil {
			return err
		}
		if _, err = coord.PostMessage(ctx, tx, a.Actor, "owner", "note", []byte(`{"v":1,"type":"note","summary":"fyi","about":["10-cockpit/I24"]}`)); err != nil {
			return err
		}
		answered, err = coord.PostMessage(ctx, tx, a.Actor, "thread:local_peer", "ask", []byte(`{"v":1,"type":"ask","summary":"asked a peer"}`))
		return err
	}))
	// The answer comes later: in its own transaction (created_at is the
	// transaction's time).
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		_, err := coord.PostMessage(ctx, tx, "thread:local_peer", a.Actor, "answer", []byte(`{"v":1,"type":"note","summary":"here"}`))
		return err
	}))
	ls, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{Unanswered: true, About: "10-cockpit/I24", Limit: 1}, time.Now())
	ok2(t, err)
	if len(ls) != 1 || ls[0].ID != open || ls[0].AnsweredAt != nil {
		t.Fatalf("unanswered about 10-cockpit/I24: %+v", ls)
	}
	all, err := coord.ReadAllLetters(ctx, pool, coord.LetterFilter{Unanswered: true}, time.Now())
	ok2(t, err)
	if len(all) != 2 {
		t.Fatalf("two open asks: %+v", all)
	}
	for _, l := range all {
		if l.ID == answered || l.Kind != "ask" {
			t.Fatalf("an answered ask or a non-ask kept: %+v", l)
		}
	}
}
