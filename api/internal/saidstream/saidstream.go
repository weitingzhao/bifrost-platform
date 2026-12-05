// Package saidstream keeps what each agent session says, as it says it, for
// the Owner to watch on Ops (ledger 8-2-comm-desk/I26).
//
// A machine's session hook posts the new lines of a session's transcript,
// already redacted on the machine; the store keeps the last PerSession lines
// of each session, of at most MaxSessions sessions, in this process's memory
// and nowhere else. Nothing is written to a database or a disk: a restart of
// platform-api starts the streams empty, and that is the contract (no record,
// no retention to manage; the record of what was decided stays in the
// ledgers and the event log). One replica serves these routes; a second
// replica would need a shared store before it could serve them.
//
// Reads: GET ?session=<transcript or thread> answers the lines after a
// cursor and may wait for the next one (a long poll, so a page streams
// without a socket of its own); GET /sessions answers each session's latest
// line. Both are the Owner's: the route that mounts them allows the admin
// role only.
package saidstream

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
	"unicode/utf8"
)

const (
	// PerSession is how many lines of one session are kept.
	PerSession = 2000
	// MaxSessions is how many sessions are kept; past it the one written to
	// longest ago is dropped whole.
	MaxSessions = 300
	// MaxText is the most runes of one line kept; a longer one is cut and
	// says so.
	MaxText = 2000
	// MaxBatch is the most lines one post may carry.
	MaxBatch = 500
	// MaxWait is the longest a read waits for a new line.
	MaxWait = 25 * time.Second
	maxBody = 1 << 20
)

var (
	transcriptRe = regexp.MustCompile(`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`)
	threadRe     = regexp.MustCompile(`^local_[0-9a-f-]{8,64}$`)
	hostRe       = regexp.MustCompile(`^[A-Za-z0-9._-]{1,64}$`)
	lineIDRe     = regexp.MustCompile(`^[A-Za-z0-9._:-]{1,128}$`)
	roles        = map[string]bool{"user": true, "assistant": true, "tool": true}
	kinds        = map[string]bool{"text": true, "tool_use": true, "tool_result": true}
)

// Line is one thing a session said or did.
type Line struct {
	Seq  int64     `json:"seq"`
	ID   string    `json:"id"`
	At   time.Time `json:"at"`
	Role string    `json:"role"`
	Kind string    `json:"kind"`
	Text string    `json:"text"`
	// Redacted says the machine replaced a secret-shaped part before posting.
	Redacted bool `json:"redacted"`
}

// Session is one session's identity and its latest line.
type Session struct {
	Transcript string    `json:"transcript"`
	Thread     string    `json:"thread,omitempty"`
	Host       string    `json:"host,omitempty"`
	Harness    string    `json:"harness"`
	Lines      int       `json:"lines"`
	Updated    time.Time `json:"updated"`
	Latest     *Line     `json:"latest,omitempty"`
}

type session struct {
	Session
	ring []Line // oldest first, at most PerSession
	ids  map[string]bool
}

// Store holds the streams. The zero value is not usable; call New.
type Store struct {
	mu       sync.Mutex
	seq      int64
	sessions map[string]*session
	threads  map[string]string // thread -> transcript
	changed  chan struct{}     // closed and replaced on every write
	now      func() time.Time
}

// New returns an empty store.
func New() *Store {
	return &Store{sessions: map[string]*session{}, threads: map[string]string{}, changed: make(chan struct{}), now: time.Now}
}

// In is one line as a hook posts it.
type In struct {
	Transcript string `json:"transcript"`
	Thread     string `json:"thread,omitempty"`
	Host       string `json:"host,omitempty"`
	Harness    string `json:"harness,omitempty"`
	ID         string `json:"id"`
	At         string `json:"at"`
	Role       string `json:"role"`
	Kind       string `json:"kind"`
	Text       string `json:"text"`
	Redacted   bool   `json:"redacted,omitempty"`
}

func (in In) check() error {
	switch {
	case !transcriptRe.MatchString(in.Transcript):
		return errors.New("transcript is not a session id")
	case in.Thread != "" && !threadRe.MatchString(in.Thread):
		return errors.New("thread is not a local_ session id")
	case in.Host != "" && !hostRe.MatchString(in.Host):
		return errors.New("host is not a short host name")
	case in.Harness != "" && in.Harness != "claude" && in.Harness != "codex":
		return errors.New("harness is claude or codex")
	case !lineIDRe.MatchString(in.ID):
		return errors.New("id is missing or not a record id")
	case !roles[in.Role]:
		return errors.New("role is user, assistant or tool")
	case !kinds[in.Kind]:
		return errors.New("kind is text, tool_use or tool_result")
	case strings.TrimSpace(in.Text) == "":
		return errors.New("text is empty")
	}
	if _, err := time.Parse(time.RFC3339Nano, in.At); err != nil {
		return errors.New("at is not an RFC 3339 time")
	}
	return nil
}

func cut(s string) string {
	if utf8.RuneCountInString(s) <= MaxText {
		return s
	}
	r := []rune(s)
	return string(r[:MaxText]) + " …[cut]"
}

// Add keeps the lines; a line whose id the session already holds is skipped.
// It answers how many were kept. Every line is checked before any is kept.
func (s *Store) Add(lines []In) (int, error) {
	for i, in := range lines {
		if err := in.check(); err != nil {
			return 0, errors.New("line " + strconv.Itoa(i) + ": " + err.Error())
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	kept := 0
	now := s.now()
	for _, in := range lines {
		ss := s.sessions[in.Transcript]
		if ss == nil {
			s.evictLocked()
			ss = &session{Session: Session{Transcript: in.Transcript, Harness: "claude"}, ids: map[string]bool{}}
			s.sessions[in.Transcript] = ss
		}
		if in.Thread != "" && ss.Thread != in.Thread {
			if ss.Thread != "" {
				delete(s.threads, ss.Thread)
			}
			ss.Thread = in.Thread
			s.threads[in.Thread] = in.Transcript
		}
		if in.Host != "" {
			ss.Host = in.Host
		}
		if in.Harness != "" {
			ss.Harness = in.Harness
		}
		if ss.ids[in.ID] {
			continue
		}
		at, _ := time.Parse(time.RFC3339Nano, in.At)
		s.seq++
		ln := Line{Seq: s.seq, ID: in.ID, At: at.UTC(), Role: in.Role, Kind: in.Kind, Text: cut(in.Text), Redacted: in.Redacted}
		if len(ss.ring) >= PerSession {
			delete(ss.ids, ss.ring[0].ID)
			ss.ring = append(ss.ring[:0], ss.ring[1:]...)
		}
		ss.ring = append(ss.ring, ln)
		ss.ids[in.ID] = true
		ss.Updated = now
		kept++
		countKept(ss.Harness)
	}
	if kept > 0 {
		close(s.changed)
		s.changed = make(chan struct{})
	}
	return kept, nil
}

// evictLocked drops the session written to longest ago when the store is full.
func (s *Store) evictLocked() {
	if len(s.sessions) < MaxSessions {
		return
	}
	var oldest *session
	for _, ss := range s.sessions {
		if oldest == nil || ss.Updated.Before(oldest.Updated) {
			oldest = ss
		}
	}
	if oldest.Thread != "" {
		delete(s.threads, oldest.Thread)
	}
	delete(s.sessions, oldest.Transcript)
}

func (s *Store) resolveLocked(key string) *session {
	if t, ok := s.threads[key]; ok {
		key = t
	}
	return s.sessions[key]
}

// After answers the session's lines with a seq above after (at most limit,
// oldest first) and whether the session is known. With wait above zero and
// nothing new, it waits up to wait for a write before answering.
func (s *Store) After(ctx context.Context, key string, after int64, limit int, wait time.Duration) (Session, []Line, bool) {
	deadline := time.Now().Add(wait)
	for {
		s.mu.Lock()
		ss := s.resolveLocked(key)
		var out []Line
		var head Session
		if ss != nil {
			head = ss.Session
			head.Lines = len(ss.ring)
			i := sort.Search(len(ss.ring), func(i int) bool { return ss.ring[i].Seq > after })
			out = append(out, ss.ring[i:]...)
			if len(out) > limit {
				out = out[:limit]
			}
		}
		changed := s.changed
		s.mu.Unlock()
		left := time.Until(deadline)
		if len(out) > 0 || left <= 0 {
			return head, out, ss != nil
		}
		t := time.NewTimer(left)
		select {
		case <-changed:
		case <-t.C:
		case <-ctx.Done():
			t.Stop()
			return head, nil, ss != nil
		}
		t.Stop()
	}
}

// Sessions answers every session with its latest line, the one written to
// most recently first.
func (s *Store) Sessions() []Session {
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]Session, 0, len(s.sessions))
	for _, ss := range s.sessions {
		h := ss.Session
		h.Lines = len(ss.ring)
		if n := len(ss.ring); n > 0 {
			l := ss.ring[n-1]
			h.Latest = &l
		}
		out = append(out, h)
	}
	sort.Slice(out, func(i, j int) bool {
		if !out[i].Updated.Equal(out[j].Updated) {
			return out[i].Updated.After(out[j].Updated)
		}
		return out[i].Transcript < out[j].Transcript
	})
	return out
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func bad(w http.ResponseWriter, msg string) {
	writeJSON(w, http.StatusBadRequest, map[string]any{"error": "bad_request", "message": msg})
}

// HandlePost keeps a hook's lines: {"lines": [In...]}.
// not-a-wall: input checks of a live-stream write (oversized body, unknown field, bad line); the stream is not a record and the hook drops what is refused, so they hold no one's work
func (s *Store) HandlePost(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Lines []In `json:"lines"`
	}
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBody))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&body); err != nil {
		bad(w, "body is not {\"lines\": [...]}: "+err.Error())
		return
	}
	if len(body.Lines) == 0 || len(body.Lines) > MaxBatch {
		bad(w, "lines holds 1 to "+strconv.Itoa(MaxBatch)+" lines")
		return
	}
	kept, err := s.Add(body.Lines)
	if err != nil {
		bad(w, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"kept": kept, "skipped": len(body.Lines) - kept})
}

// HandleGet answers ?session=<transcript or thread>&after=<seq>&limit=<n>&wait=<seconds>.
func (s *Store) HandleGet(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	key := q.Get("session")
	if !transcriptRe.MatchString(key) && !threadRe.MatchString(key) {
		bad(w, "session is a transcript id or a local_ thread id")
		return
	}
	after, limit, wait := int64(0), 200, time.Duration(0)
	if v := q.Get("after"); v != "" {
		n, err := strconv.ParseInt(v, 10, 64)
		if err != nil || n < 0 {
			bad(w, "after is a seq, 0 or more")
			return
		}
		after = n
	}
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 || n > PerSession {
			bad(w, "limit is 1 to "+strconv.Itoa(PerSession))
			return
		}
		limit = n
	}
	if v := q.Get("wait"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 0 || time.Duration(n)*time.Second > MaxWait {
			bad(w, "wait is 0 to "+strconv.Itoa(int(MaxWait/time.Second))+" seconds")
			return
		}
		wait = time.Duration(n) * time.Second
	}
	head, lines, known := s.After(r.Context(), key, after, limit, wait)
	if !known {
		writeJSON(w, http.StatusNotFound, map[string]any{"error": "not_found", "message": "no stream for this session since platform-api started"})
		return
	}
	if lines == nil {
		lines = []Line{}
	}
	next := after
	if n := len(lines); n > 0 {
		next = lines[n-1].Seq
	}
	writeJSON(w, http.StatusOK, map[string]any{"session": head, "lines": lines, "next": next, "kept": PerSession, "persisted": false})
}

// HandleSessions answers every session's latest line.
func (s *Store) HandleSessions(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]any{"sessions": s.Sessions(), "max_sessions": MaxSessions, "persisted": false})
}

// Lines kept since this process started, by harness. The counter carries no
// text, so anyone who reads /metrics can see whether a harness's hook reaches
// the store while the lines themselves stay behind the admin route (ledger
// 8-2-comm-desk/I28: a Codex session's lines could not be checked without
// the admin role).
var keptClaude, keptCodex atomic.Int64

func countKept(harness string) {
	if harness == "codex" {
		keptCodex.Add(1)
		return
	}
	keptClaude.Add(1)
}

// WriteMetrics appends the said-stream series to a /metrics body.
func WriteMetrics(b *strings.Builder) {
	b.WriteString("# HELP bifrost_said_stream_lines_kept_total Session lines the said-stream store kept since platform-api started, by harness\n")
	b.WriteString("# TYPE bifrost_said_stream_lines_kept_total counter\n")
	b.WriteString("bifrost_said_stream_lines_kept_total{harness=\"claude\"} " + strconv.FormatInt(keptClaude.Load(), 10) + "\n")
	b.WriteString("bifrost_said_stream_lines_kept_total{harness=\"codex\"} " + strconv.FormatInt(keptCodex.Load(), 10) + "\n")
}
