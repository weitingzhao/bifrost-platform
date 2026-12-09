package agentthreads

import (
	"context"
	"sort"
	"time"
)

// LastBeats is each session's last heartbeat, for a reading in the same
// process (the map's workforce read judges a seat awake from it). The key
// is the session as the roster names it: the desktop sidebar thread
// (local_…) when the beat carried one, else the beat's own thread (a Codex
// session id as written, with no prefix). A session with several threads
// keeps its newest beat. Read-only.
func (h *Handler) LastBeats(_ context.Context) (map[string]time.Time, error) {
	st, err := h.rec.State()
	if err != nil {
		return nil, err
	}
	out := make(map[string]time.Time, len(st.Threads))
	for _, t := range st.Threads {
		k := t.Sidebar
		if k == "" {
			k = t.Thread
		}
		if k == "" || t.At.IsZero() {
			continue
		}
		if t.At.After(out[k]) {
			out[k] = t.At
		}
	}
	return out, nil
}

// Titles is each session's title as its newest titled beat sent it, keyed
// like LastBeats (the desktop sidebar thread when the beat carried one, else
// the beat's own thread); a session that never sent a title is left out. For
// a reading in the same process (the map's workforce read shows a seat's
// thread by the title its desktop sidebar shows). Read-only.
func (h *Handler) Titles(_ context.Context) (map[string]string, error) {
	st, err := h.rec.State()
	if err != nil {
		return nil, err
	}
	out := map[string]string{}
	at := map[string]time.Time{}
	for _, t := range st.Threads {
		k := t.Sidebar
		if k == "" {
			k = t.Thread
		}
		if k == "" || t.Title == "" {
			continue
		}
		if cur, ok := at[k]; ok && !t.At.After(cur) {
			continue
		}
		out[k], at[k] = t.Title, t.At
	}
	return out, nil
}

// Session is one harness session as the thread list keys it.
type Session struct {
	Vendor   string
	Thread   string
	LastBeat time.Time
	// Host and HarnessVersion are as its beats say; SpawnedFrom is the
	// desktop thread that started it, "" for none.
	Host           string
	HarnessVersion string
	SpawnedFrom    string
}

// Sessions is each session key's harness sessions, keyed like LastBeats (the
// desktop sidebar thread when the beat carried one, else the beat's own
// thread), newest beat first. For a reading in the same process (the map's
// workforce read names a seat's sessions, so a page can join it with the
// thread list, which does not list the sidebar). Read-only.
func (h *Handler) Sessions(_ context.Context) (map[string][]Session, error) {
	st, err := h.rec.State()
	if err != nil {
		return nil, err
	}
	out := map[string][]Session{}
	for _, t := range st.Threads {
		k := t.Sidebar
		if k == "" {
			k = t.Thread
		}
		if k == "" || t.Thread == "" {
			continue
		}
		out[k] = append(out[k], Session{Vendor: t.Vendor, Thread: t.Thread, LastBeat: t.At, Host: t.Host, HarnessVersion: t.HarnessVersion, SpawnedFrom: t.SpawnedFrom})
	}
	for _, ss := range out {
		sort.Slice(ss, func(i, j int) bool {
			if !ss[i].LastBeat.Equal(ss[j].LastBeat) {
				return ss[i].LastBeat.After(ss[j].LastBeat)
			}
			return ss[i].Vendor+"/"+ss[i].Thread < ss[j].Vendor+"/"+ss[j].Thread
		})
	}
	return out, nil
}

// Spawned is one desktop thread another one started (a side session).
type Spawned struct {
	// Sidebar is the thread (local_…), SpawnedFrom the thread that started it.
	Sidebar     string
	SpawnedFrom string
	// Title is the newest title its sessions sent; LastBeat its newest beat.
	Title    string
	LastBeat time.Time
}

// Spawned lists the desktop threads whose beats named the thread that
// started them, one per sidebar thread, the opener from its newest session
// that named one; heard since `since` (zero: all kept). Title and LastBeat
// are over all the sidebar's sessions: a session resumed or compacted into a
// new one does not send spawned_from again, and its beats are still that
// thread's. For a reading in the same process (the map's workforce read
// hangs side sessions under the seat that opened them). Read-only.
func (h *Handler) Spawned(_ context.Context, since time.Time) ([]Spawned, error) {
	st, err := h.rec.State()
	if err != nil {
		return nil, err
	}
	by := map[string]Spawned{}
	opened := map[string]time.Time{}
	for _, t := range st.Threads {
		if t.Sidebar == "" || t.SpawnedFrom == "" {
			continue
		}
		if cur, ok := opened[t.Sidebar]; ok && !t.At.After(cur) {
			continue
		}
		by[t.Sidebar], opened[t.Sidebar] = Spawned{Sidebar: t.Sidebar, SpawnedFrom: t.SpawnedFrom}, t.At
	}
	titled := map[string]time.Time{}
	for _, t := range st.Threads {
		s, ok := by[t.Sidebar]
		if !ok {
			continue
		}
		if t.At.After(s.LastBeat) {
			s.LastBeat = t.At
		}
		if cur, ok := titled[t.Sidebar]; t.Title != "" && (!ok || t.At.After(cur)) {
			s.Title, titled[t.Sidebar] = t.Title, t.At
		}
		by[t.Sidebar] = s
	}
	for k, s := range by {
		if s.LastBeat.Before(since) {
			delete(by, k)
		}
	}
	out := make([]Spawned, 0, len(by))
	for _, s := range by {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Sidebar < out[j].Sidebar })
	return out, nil
}
