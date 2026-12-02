package server

import (
	"net/http"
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
