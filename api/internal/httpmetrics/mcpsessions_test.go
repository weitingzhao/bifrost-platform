package httpmetrics

import (
	"net/http/httptest"
	"testing"
	"time"
)

// Origin: 2026-12-02, Ops could not say which sessions run the newest MCP:
// the commit a server started from was written only to the machine it ran
// on. The server names it on every request, and the platform keeps each
// session's last.
func TestMCPSessionsKeepEachSessionsLast(t *testing.T) {
	now := time.Date(2026, 12, 2, 22, 0, 0, 0, time.UTC)
	s := mcpSessions{now: func() time.Time { return now }}
	req := func(session, code, behind, harness string) {
		r := httptest.NewRequest("GET", "/api/v1/whoami", nil)
		r.Header.Set(sessionHeader, session)
		r.Header.Set(mcpCodeHeader, code)
		r.Header.Set(harnessHeader, harness)
		if behind != "" {
			r.Header.Set(mcpBehindHeader, behind)
		}
		s.record(r, 0, 0)
	}
	req("local_a", "aaaaaaa", "2", "claude")
	now = now.Add(time.Minute)
	req("local_a", "bbbbbbb", "0", "claude")
	req("codex-1", "ccccccc", "", "codex")
	req("local_x", "not-a-sha", "0", "claude")
	req("", "ddddddd", "0", "claude")
	got := s.list()
	if len(got) != 2 {
		t.Fatalf("want 2 sessions, got %+v", got)
	}
	a := got[0]
	if a.Session != "local_a" && got[1].Session == "local_a" {
		a = got[1]
	}
	if a.Code != "bbbbbbb" || a.Behind == nil || *a.Behind != 0 || a.Calls != 2 || a.Harness != "claude" {
		t.Fatalf("local_a: %+v", a)
	}
	for _, e := range got {
		if e.Session == "codex-1" && e.Behind != nil {
			t.Fatalf("an uncounted behind is nil: %+v", e)
		}
	}
	now = now.Add(25 * time.Hour)
	if got := s.list(); len(got) != 0 {
		t.Fatalf("a session not seen for a day is dropped: %+v", got)
	}
}

// Control: the table is bounded; past the bound the session seen longest
// ago goes.
func TestMCPSessionsBounded(t *testing.T) {
	now := time.Date(2026, 12, 2, 22, 0, 0, 0, time.UTC)
	s := mcpSessions{now: func() time.Time { return now }}
	for i := 0; i < mcpSessionsKept+3; i++ {
		now = now.Add(time.Second)
		r := httptest.NewRequest("GET", "/x", nil)
		r.Header.Set(sessionHeader, "s"+time.Duration(i).String())
		r.Header.Set(mcpCodeHeader, "abcdef1")
		s.record(r, 0, 0)
	}
	if n := len(s.list()); n != mcpSessionsKept {
		t.Fatalf("kept %d, want %d", n, mcpSessionsKept)
	}
}
