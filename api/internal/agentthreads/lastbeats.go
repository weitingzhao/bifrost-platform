package agentthreads

import (
	"context"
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
