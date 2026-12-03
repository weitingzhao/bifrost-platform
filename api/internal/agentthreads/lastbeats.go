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
// started them, one per sidebar thread, from its newest session that named
// one; heard since `since` (zero: all kept). For a reading in the same
// process (the map's workforce read hangs side sessions under the seat that
// opened them). Read-only.
func (h *Handler) Spawned(_ context.Context, since time.Time) ([]Spawned, error) {
	st, err := h.rec.State()
	if err != nil {
		return nil, err
	}
	by := map[string]Spawned{}
	for _, t := range st.Threads {
		if t.Sidebar == "" || t.SpawnedFrom == "" || t.At.Before(since) {
			continue
		}
		if cur, ok := by[t.Sidebar]; ok && !t.At.After(cur.LastBeat) {
			continue
		}
		by[t.Sidebar] = Spawned{Sidebar: t.Sidebar, SpawnedFrom: t.SpawnedFrom, Title: t.Title, LastBeat: t.At}
	}
	out := make([]Spawned, 0, len(by))
	for _, s := range by {
		out = append(out, s)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Sidebar < out[j].Sidebar })
	return out, nil
}
