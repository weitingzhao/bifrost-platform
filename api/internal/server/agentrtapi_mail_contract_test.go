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

// 2026-12-02, LANE-COMMTASK: work handed by note letters had no state; a task
// letter's state is read from the letters about it. One task through its
// whole life on the routes: queued, claimed by the receiver's read,
// delivered by a letter naming it in task_id, accepted by its sender.
func TestATaskLetterIsQueuedClaimedDeliveredAndAccepted(t *testing.T) {
	t.Parallel()
	pool, _ := world(t)
	s := server(t, pool)
	first := map[string]any{"idempotency_key": "k1", "scope": "mission", "scope_ref": "M-1", "kind": "pause", "reason": "the first write of the session"}
	if code, out := call(t, s, "operator", "POST", "controls", first, session, "s1"); code != http.StatusOK {
		t.Fatalf("the first write registers the session: %d %v", code, out)
	}
	task := `{"v":1,"type":"task","summary":"run the gate tests","task":{"task":"run go test ./internal/bus/...","repo":"bifrost-platform","acceptance":"go test passes","priority":"urgent"}}`
	code, sent := call(t, s, "admin", "POST", "messages", map[string]any{"to": "thread:s1", "kind": "handover", "body": task})
	if code != http.StatusOK {
		t.Fatalf("send the task: %d %v", code, sent)
	}
	id, sender := sent["message_id"].(string), sent["from"].(string)
	state := func(who string, hdr ...string) (string, float64) {
		t.Helper()
		args := append([]string{}, hdr...)
		code, got := call(t, s, who, "GET", "tasks?for=thread:s1&state=all", nil, args...)
		ts, _ := got["tasks"].([]any)
		if code != http.StatusOK || len(ts) != 1 {
			t.Fatalf("%s reads the tasks: %d %v", who, code, got)
		}
		tk := ts[0].(map[string]any)
		p, _ := tk["position"].(float64)
		return tk["state"].(string), p
	}
	if st, p := state("viewer"); st != "queued" || p != 1 {
		t.Fatalf("a sent task reads %s at %v, want queued at 1", st, p)
	}
	if code, out := call(t, s, "operator", "POST", "messages/ack", map[string]any{"message_ids": []string{id}}, session, "s1"); code != http.StatusOK {
		t.Fatalf("the receiver reads it: %d %v", code, out)
	}
	if st, _ := state("operator", session, "s1"); st != "claimed" {
		t.Fatalf("a read task reads %s, want claimed", st)
	}
	deliver := `{"v":1,"type":"deliver","summary":"tests pass","task_id":"` + id + `"}`
	if code, out := call(t, s, "operator", "POST", "messages", map[string]any{"to": sender, "kind": "handover", "body": deliver}, session, "s1"); code != http.StatusOK {
		t.Fatalf("deliver: %d %v", code, out)
	}
	if st, _ := state("viewer"); st != "delivered" {
		t.Fatalf("a delivered task reads %s", st)
	}
	verdict := `{"v":1,"type":"note","summary":"accepted","task_id":"` + id + `","verdict":"accepted"}`
	if code, out := call(t, s, "admin", "POST", "messages", map[string]any{"to": "thread:s1", "kind": "note", "body": verdict}); code != http.StatusOK {
		t.Fatalf("accept: %d %v", code, out)
	}
	if st, _ := state("viewer"); st != "accepted" {
		t.Fatalf("an accepted task reads %s", st)
	}
	if code, got := call(t, s, "viewer", "GET", "tasks?for=thread:s1", nil); code != http.StatusOK || len(got["tasks"].([]any)) != 0 {
		t.Errorf("the open tasks still hold an accepted one: %d %v", code, got)
	}
}
