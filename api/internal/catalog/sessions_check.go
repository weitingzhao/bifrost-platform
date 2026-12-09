package catalog

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// sessionsWithin is how recently a session beat to count as running: one
// between turns sends nothing. A seat's may be quiet for SidesWithin.
const sessionsWithin = 24 * time.Hour

// deskWorker starts the name of a session the work desk starts for one
// task (m_01M9E913E4).
const deskWorker = "codex-codex-w-"

// RunningOn is how many running sessions one machine has on one version.
// Host is the name the machine's heartbeat gives: one machine whose name
// changes reads as two. Version is "" when the beat carries none.
type RunningOn struct {
	Host     string `json:"host"`
	Vendor   string `json:"vendor"`
	Version  string `json:"version"`
	Sessions int    `json:"sessions"`
}

// sessionCheck compares the roster's sessions with the heartbeats.
// not_live: a seat's session quiet for SidesWithin. not_registered: a running
// session no row names and no other session started (a side session is its
// opener's; a run-… one is a wrapped background run; a codex-codex-w-… one
// is the work desk's, one per task, gone when it is done).
func (s *Scanner) sessionCheck(ctx context.Context, in StatusInputs) ClassCheck {
	c := ClassCheck{Class: "agent-session", NotRegistered: []string{}, NotLive: []string{}}
	seats := s.seatsDoc().Seats
	if len(seats) == 0 {
		c.Note = "no seat roster is kept"
		return c
	}
	if in.Sessions == nil {
		c.Note = "the heartbeats are not readable on this platform"
		return c
	}
	heard, err := in.Sessions(ctx)
	if err != nil {
		c.Note = "the heartbeats did not read: " + err.Error()
		return c
	}
	now := s.now()
	rows, due := map[string]bool{}, map[string]string{}
	for _, st := range seats {
		key := strings.TrimPrefix(st.Thread, "thread:")
		if key == "" {
			continue
		}
		rows[key] = true
		// A liaison's row is another seat's session; an outside seat may be
		// no harness session at all (a script).
		if st.Ended == "" && st.Via != "liaison" && st.Kind != "outside" && due[key] == "" {
			due[key] = st.Seat
		}
	}
	on := map[RunningOn]int{}
	for key, refs := range heard {
		if len(refs) == 0 || strings.HasPrefix(refs[0].Thread, "run-") || strings.HasPrefix(key, deskWorker) || now.Sub(refs[0].LastBeat) > sessionsWithin {
			continue
		}
		c.Live++
		on[RunningOn{Host: refs[0].Host, Vendor: refs[0].Vendor, Version: refs[0].Version}]++
		side := false
		for _, r := range refs {
			side = side || r.spawnedFrom != ""
		}
		if !rows[key] && !side {
			c.NotRegistered = append(c.NotRegistered, fmt.Sprintf("%s (%s on %s)", key, refs[0].Vendor, refs[0].Host))
		}
	}
	for key, seat := range due {
		if refs := heard[key]; len(refs) == 0 || now.Sub(refs[0].LastBeat) > SidesWithin {
			c.NotLive = append(c.NotLive, seat+" ("+key+")")
		}
	}
	for r, n := range on {
		r.Sessions = n
		c.Running = append(c.Running, r)
	}
	sort.Slice(c.Running, func(i, j int) bool {
		a, b := c.Running[i], c.Running[j]
		if a.Sessions != b.Sessions {
			return a.Sessions > b.Sessions
		}
		return a.Host+a.Vendor+a.Version < b.Host+b.Vendor+b.Version
	})
	sort.Strings(c.NotRegistered)
	sort.Strings(c.NotLive)
	c.Registered, c.Measured = len(due), true
	c.Note = "live: sessions heard from in the last 24 hours, by machine and version in running; not live: a seat's session not heard from in 7 days. Doorbells, local servers and worktrees are not measured: nothing reports them"
	return c
}

// NewSessionRef is one session of the thread list; from is the thread that
// started it, "" for none.
func NewSessionRef(vendor, thread, host, version, from string, beat time.Time) SessionRef {
	return SessionRef{Vendor: vendor, Thread: thread, Host: host, Version: version, LastBeat: beat.UTC(), spawnedFrom: from}
}
