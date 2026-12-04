package saidstream

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Tests origin: 2026-12-03, ledger 8-2-comm-desk/I26 (the live session stream).

const tr = "0f8a1c2e-1111-4222-8333-444455556666"

func line(id, text string) In {
	return In{Transcript: tr, Thread: "local_ab850773-fe26-40fa", Host: "mac", ID: id, At: "2026-12-03T19:00:00Z", Role: "assistant", Kind: "text", Text: text}
}

func TestKeepsLinesOnceAndReadsByThread(t *testing.T) {
	s := New()
	if n, err := s.Add([]In{line("a", "one"), line("b", "two")}); err != nil || n != 2 {
		t.Fatalf("add: %d %v", n, err)
	}
	// The hook re-sends after a failed post: the same id is skipped.
	if n, _ := s.Add([]In{line("b", "two"), line("c", "three")}); n != 1 {
		t.Fatalf("re-sent line kept again: %d", n)
	}
	head, got, known := s.After(context.Background(), "local_ab850773-fe26-40fa", 1, 10, 0)
	if !known || len(got) != 2 || got[0].Text != "two" || head.Host != "mac" || head.Lines != 3 {
		t.Fatalf("read by thread after 1: %v %+v %+v", known, head, got)
	}
}

func TestKeepsOnlyTheLastPerSession(t *testing.T) {
	s := New()
	for i := 0; i < PerSession+5; i++ {
		if _, err := s.Add([]In{line(fmt.Sprint(i), "x")}); err != nil {
			t.Fatal(err)
		}
	}
	_, got, _ := s.After(context.Background(), tr, 0, PerSession, 0)
	if len(got) != PerSession || got[0].ID != "5" {
		t.Fatalf("ring: %d first %s", len(got), got[0].ID)
	}
	// An id that fell out of the ring is new again.
	if n, _ := s.Add([]In{line("0", "x")}); n != 1 {
		t.Fatal("an id past the ring was skipped")
	}
}

func TestDropsTheSessionWrittenLongestAgo(t *testing.T) {
	s := New()
	at := time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC)
	s.now = func() time.Time { at = at.Add(time.Second); return at }
	for i := 0; i < MaxSessions+1; i++ {
		in := line("a", "x")
		in.Thread = ""
		in.Transcript = fmt.Sprintf("0f8a1c2e-1111-4222-8333-%012d", i)
		if _, err := s.Add([]In{in}); err != nil {
			t.Fatal(err)
		}
	}
	all := s.Sessions()
	if len(all) != MaxSessions || all[len(all)-1].Transcript != "0f8a1c2e-1111-4222-8333-000000000001" {
		t.Fatalf("eviction: %d last %s", len(all), all[len(all)-1].Transcript)
	}
}

func TestRefusesABadBatchWhole(t *testing.T) {
	s := New()
	bad := line("b", "x")
	bad.Role = "system"
	if _, err := s.Add([]In{line("a", "ok"), bad}); err == nil || !strings.Contains(err.Error(), "line 1") {
		t.Fatalf("bad line: %v", err)
	}
	if len(s.Sessions()) != 0 {
		t.Fatal("a refused batch kept its good lines")
	}
}

func TestCutsALongLine(t *testing.T) {
	s := New()
	s.Add([]In{line("a", strings.Repeat("字", MaxText+10))})
	_, got, _ := s.After(context.Background(), tr, 0, 1, 0)
	if !strings.HasSuffix(got[0].Text, "[cut]") {
		t.Fatal("not cut")
	}
}

func TestWaitWakesOnWrite(t *testing.T) {
	s := New()
	s.Add([]In{line("a", "one")})
	done := make(chan []Line)
	go func() {
		_, got, _ := s.After(context.Background(), tr, 1, 10, 5*time.Second)
		done <- got
	}()
	time.Sleep(50 * time.Millisecond)
	s.Add([]In{line("b", "two")})
	select {
	case got := <-done:
		if len(got) != 1 || got[0].Text != "two" {
			t.Fatalf("woken with %+v", got)
		}
	case <-time.After(3 * time.Second):
		t.Fatal("the wait did not wake on a write")
	}
}

func TestRoutes(t *testing.T) {
	s := New()
	body, _ := json.Marshal(map[string]any{"lines": []In{line("a", "hello")}})
	rec := httptest.NewRecorder()
	s.HandlePost(rec, httptest.NewRequest("POST", "/", strings.NewReader(string(body))))
	if rec.Code != 200 {
		t.Fatalf("post: %d %s", rec.Code, rec.Body)
	}
	rec = httptest.NewRecorder()
	s.HandleGet(rec, httptest.NewRequest("GET", "/?session="+tr, nil))
	var got struct {
		Lines     []Line `json:"lines"`
		Next      int64  `json:"next"`
		Persisted bool   `json:"persisted"`
	}
	json.Unmarshal(rec.Body.Bytes(), &got)
	if rec.Code != 200 || len(got.Lines) != 1 || got.Next != 1 || got.Persisted {
		t.Fatalf("get: %d %s", rec.Code, rec.Body)
	}
	rec = httptest.NewRecorder()
	s.HandleGet(rec, httptest.NewRequest("GET", "/?session=0f8a1c2e-1111-4222-8333-999999999999", nil))
	if rec.Code != http.StatusNotFound {
		t.Fatalf("unknown session: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	s.HandleSessions(rec, httptest.NewRequest("GET", "/", nil))
	if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"hello"`) {
		t.Fatalf("sessions: %d %s", rec.Code, rec.Body)
	}
}

// 2026-12-03 (I26): the Console marks a line the machine redacted; the flag is kept as posted.
func TestKeepsTheRedactedMark(t *testing.T) {
	s := New()
	in := line("a", "password=[redacted]")
	in.Redacted = true
	s.Add([]In{in, line("b", "plain")})
	_, got, _ := s.After(context.Background(), tr, 0, 10, 0)
	if !got[0].Redacted || got[1].Redacted {
		t.Fatalf("marks: %+v", got)
	}
}

// Origin: 2026-12-04, ledger 8-2-comm-desk/I28: whether a Codex session's
// lines reached PROD could not be checked without the admin role; the
// counter answers it without the text. A re-sent line is not counted twice.
func TestCountsKeptLinesByHarness(t *testing.T) {
	read := func() string { var b strings.Builder; WriteMetrics(&b); return b.String() }
	claude0, codex0 := keptClaude.Load(), keptCodex.Load()
	s := New()
	cx := In{Transcript: "01a24020-4be6-7572-95a6-99a230e0ad09", Harness: "codex", ID: "x", At: "2026-12-04T09:00:00Z", Role: "user", Kind: "text", Text: "hi"}
	if _, err := s.Add([]In{line("a", "one"), cx, cx}); err != nil {
		t.Fatal(err)
	}
	if keptClaude.Load()-claude0 != 1 || keptCodex.Load()-codex0 != 1 {
		t.Fatalf("kept counts: claude +%d codex +%d", keptClaude.Load()-claude0, keptCodex.Load()-codex0)
	}
	want := fmt.Sprintf("bifrost_said_stream_lines_kept_total{harness=\"codex\"} %d\n", keptCodex.Load())
	if !strings.Contains(read(), want) {
		t.Fatalf("exposition lacks %q:\n%s", want, read())
	}
}
