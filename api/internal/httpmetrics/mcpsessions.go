package httpmetrics

import (
	"fmt"
	"net/http"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// Which MCP code each session runs: the platform MCP server names, on every
// request, the commit it started from (X-Bifrost-MCP-Code) and how many
// commits that changed mcp/platform/src lie between it and the origin/main its
// checkout last fetched (X-Bifrost-MCP-Behind). The last of each session is
// kept in memory, so Ops can say which sessions run the newest MCP and which
// still run an older one. Like the tool counts these are claims, a reading
// only: nothing is allowed or refused on them. A platform restart empties
// the table; the sessions fill it again with their next calls.
const (
	mcpCodeHeader   = "X-Bifrost-MCP-Code"
	mcpBehindHeader = "X-Bifrost-MCP-Behind"
	sessionHeader   = "X-Bifrost-Session"
	// mcpSessionsKept bounds the table; the session seen longest ago goes first.
	mcpSessionsKept = 500
	// mcpSessionsAge drops a session not seen for a day.
	mcpSessionsAge = 24 * time.Hour
)

var (
	mcpCodeRE    = regexp.MustCompile(`^[0-9a-f]{7,40}$`)
	mcpSessionRE = regexp.MustCompile(`^[A-Za-z0-9_.:-]{1,120}$`)
)

// MCPSession is the last a session's MCP server said about its code.
type MCPSession struct {
	Session string `json:"session"`
	Harness string `json:"harness"`
	Code    string `json:"code"`
	// Behind is nil when the server could not count it.
	Behind   *int      `json:"behind"`
	LastSeen time.Time `json:"last_seen"`
	Calls    uint64    `json:"calls"`
	// Bytes and Seconds add up the platform's answers to this session since it was first seen
	// (or since the platform restarted): body bytes written, and time spent, long polls included.
	Bytes   uint64  `json:"bytes"`
	Seconds float64 `json:"seconds"`
}

type mcpSessions struct {
	mu   sync.Mutex
	byID map[string]*MCPSession
	now  func() time.Time
}

func (s *mcpSessions) record(r *http.Request, bytes int, d time.Duration) {
	code := strings.TrimSpace(r.Header.Get(mcpCodeHeader))
	session := strings.TrimSpace(r.Header.Get(sessionHeader))
	if !mcpCodeRE.MatchString(code) || !mcpSessionRE.MatchString(session) {
		return
	}
	harness := strings.TrimSpace(r.Header.Get(harnessHeader))
	if !harnesses[harness] {
		harness = otherLabel
	}
	var behind *int
	if n, err := strconv.Atoi(strings.TrimSpace(r.Header.Get(mcpBehindHeader))); err == nil && n >= 0 {
		behind = &n
	}
	now := time.Now
	if s.now != nil {
		now = s.now
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.byID == nil {
		s.byID = map[string]*MCPSession{}
	}
	e := s.byID[session]
	if e == nil {
		if len(s.byID) >= mcpSessionsKept {
			s.dropOldest()
		}
		e = &MCPSession{Session: session}
		s.byID[session] = e
	}
	e.Harness, e.Code, e.Behind, e.LastSeen = harness, code, behind, now().UTC()
	e.Calls++
	if bytes > 0 {
		e.Bytes += uint64(bytes)
	}
	e.Seconds += d.Seconds()
}

func (s *mcpSessions) dropOldest() {
	var oldest string
	for id, e := range s.byID {
		if oldest == "" || e.LastSeen.Before(s.byID[oldest].LastSeen) {
			oldest = id
		}
	}
	delete(s.byID, oldest)
}

func (s *mcpSessions) list() []MCPSession {
	now := time.Now
	if s.now != nil {
		now = s.now
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	out := make([]MCPSession, 0, len(s.byID))
	for id, e := range s.byID {
		if now().Sub(e.LastSeen) > mcpSessionsAge {
			delete(s.byID, id)
			continue
		}
		out = append(out, *e)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].LastSeen.After(out[j].LastSeen) })
	return out
}

// MCPSessions lists the sessions seen in the last day, the most recent first.
func (m *Metrics) MCPSessions() []MCPSession { return m.sessions.list() }

// writeSessions exports the session table so a reading can sum a fixed window
// the same way twice (the table itself lives in memory for a day):
//
//	mcp_session_calls_total{session,harness}            counter
//	mcp_session_response_bytes_total{session,harness}   counter
//	mcp_session_duration_seconds_total{session,harness} counter
//
// session is the X-Bifrost-Session claim, checked against mcpSessionRE; the
// table keeps at most mcpSessionsKept, so the label set stays bounded. A session
// dropped after a day, or a platform restart, ends or resets its series, which
// increase() reads as it reads any counter reset. Seat and domain are joined by
// the reader from the roster, not here.
func (s *mcpSessions) write(b *strings.Builder) {
	items := s.list()
	sort.Slice(items, func(i, j int) bool { return items[i].Session < items[j].Session })
	fams := [...]struct{ name, help string }{
		{"mcp_session_calls_total", "Platform requests from an MCP session, by session and harness."},
		{"mcp_session_response_bytes_total", "Response body bytes the platform wrote to an MCP session, by session and harness."},
		{"mcp_session_duration_seconds_total", "Platform time spent on an MCP session's requests, long polls included, by session and harness."},
	}
	for f, fam := range fams {
		fmt.Fprintf(b, "# HELP %s %s\n# TYPE %s counter\n", fam.name, fam.help, fam.name)
		for _, it := range items {
			var v string
			switch f {
			case 0:
				v = strconv.FormatUint(it.Calls, 10)
			case 1:
				v = strconv.FormatUint(it.Bytes, 10)
			default:
				v = strconv.FormatFloat(it.Seconds, 'g', -1, 64)
			}
			fmt.Fprintf(b, "%s{session=%q,harness=%q} %s\n", fam.name, it.Session, it.Harness, v)
		}
	}
}
