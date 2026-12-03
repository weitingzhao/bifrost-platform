package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"testing"
)

// Origin: 2026-12-02, the mail routes gained two answers on their contract:
// a send says the receiver's mail state (recipient), except for the status
// board, which is not read as mail; an acknowledgement may name an age in
// place of ids, and not both. A fresh letter is not archived by age (the
// control for the age path).
func TestMailRoutesRecipientAndArchiveByAge(t *testing.T) {
	t.Parallel()
	pool, _ := world(t)
	s := server(t, pool)
	as := func(method, path string, body any) (int, map[string]any) {
		t.Helper()
		return call(t, s, "operator", method, path, body, session, "s1")
	}
	first := map[string]any{"idempotency_key": "k1", "scope": "mission", "scope_ref": "M-1", "kind": "pause", "reason": "the first write of the session"}
	if code, out := as("POST", "controls", first); code != http.StatusOK {
		t.Fatalf("the first write registers the session: %d %v", code, out)
	}
	code, out := call(t, s, "admin", "POST", "messages", map[string]any{"to": "thread:s1", "kind": "note", "body": "for s1"})
	if code != http.StatusOK {
		t.Fatalf("a message to the thread: %d %v", code, out)
	}
	if r, ok := out["recipient"].(map[string]any); !ok || r["unread"] != float64(0) || r["note"] != nil {
		t.Errorf("a send to a reading thread: recipient %v, want 0 other unread and no note", out["recipient"])
	}
	if code, out := call(t, s, "admin", "POST", "messages", map[string]any{"to": "controller", "kind": "note", "body": "a status"}); code != http.StatusOK || out["recipient"] != nil {
		t.Errorf("a send to the status board: %d %v, want no recipient", code, out)
	}
	if code, out := as("POST", "messages/ack", map[string]any{"older_than_days": 1}); code != http.StatusOK || len(out["acknowledged"].([]any)) != 0 {
		t.Errorf("a fresh letter archived by age: %d %v", code, out)
	}
	_, inbox := as("GET", "messages", nil)
	msgs, _ := inbox["messages"].([]any)
	if len(msgs) != 1 {
		t.Fatalf("the thread's mail after archiving by age: %v", inbox)
	}
	msg := msgs[0].(map[string]any)["message_id"]
	if code, out := as("POST", "messages/ack", map[string]any{"message_ids": []any{msg}, "older_than_days": 1}); code != http.StatusBadRequest {
		t.Errorf("ids and an age together: %d %v, want 400", code, out)
	}
	if code, _ := as("POST", "messages/ack", map[string]any{"older_than_days": 91}); code < 400 || code >= 500 {
		t.Errorf("an age past 90 days: %d, want a 4xx", code)
	}
}

// Origin: 2026-12-02, the letters between agents go on the Ops page: the
// Console's viewer token and the Owner read them masked. An agent thread was
// refused until #850 (LAW-17 四: no incident and no block on record); its read
// is now served and recorded once a day as seat.letters.read. A send whose
// text looks like a secret gets a note (a plain one does not: its control).
func TestLettersAreReadByTheConsoleAndAThreadsReadIsRecorded(t *testing.T) {
	t.Parallel()
	pool, _ := world(t)
	s := server(t, pool)
	first := map[string]any{"idempotency_key": "k1", "scope": "mission", "scope_ref": "M-1", "kind": "pause", "reason": "the first write of the session"}
	if code, out := call(t, s, "operator", "POST", "controls", first, session, "s1"); code != http.StatusOK {
		t.Fatalf("the first write registers the session: %d %v", code, out)
	}
	_, out := call(t, s, "admin", "POST", "messages", map[string]any{"to": "thread:s1", "kind": "note", "body": "api_key=abcdef0123456789xyz"})
	if out["secret_note"] == nil {
		t.Errorf("a letter with a key: no secret_note in %v", out)
	}
	_, plain := call(t, s, "admin", "POST", "messages", map[string]any{"to": "thread:s1", "kind": "note", "body": "hello"})
	if plain["secret_note"] != nil {
		t.Errorf("a plain letter got a secret_note: %v", plain)
	}
	for _, who := range []string{"viewer", "admin"} {
		code, got := call(t, s, who, "GET", "letters", nil)
		ls, _ := got["letters"].([]any)
		if code != http.StatusOK || len(ls) < 2 {
			t.Fatalf("%s reads the letters: %d %v", who, code, got)
		}
		for _, l := range ls {
			if strings.Contains(fmt.Sprint(l.(map[string]any)["text"]), "abcdef0123456789xyz") {
				t.Fatalf("%s got an unmasked key: %v", who, l)
			}
		}
	}
	for range 2 {
		if code, got := call(t, s, "operator", "GET", "letters", nil, session, "s1"); code != http.StatusOK {
			t.Fatalf("an agent thread's read of the letters was not served: %d %v", code, got)
		}
	}
	var n int
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM agentrt.event WHERE event_type = 'seat.letters.read'
	  AND body_json->>'reader' = 'thread:s1' AND body_json->>'route' = 'letters'`).Scan(&n); err != nil || n != 1 {
		t.Errorf("two reads by a thread in a day: %d records (%v), want 1", n, err)
	}
	if err := pool.QueryRow(context.Background(), `SELECT count(*) FROM agentrt.event WHERE event_type = 'seat.letters.read'
	  AND body_json->>'reader' NOT LIKE 'thread:%'`).Scan(&n); err != nil || n != 0 {
		t.Errorf("the Owner's or the viewer's read was recorded: %d (%v)", n, err)
	}
}
