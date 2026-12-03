package agentthreads

import (
	"context"
	"path/filepath"
	"testing"
	"time"
)

// Origin: 2026-12-03, the workshop's workforce contract (11-station I41): a
// seat is awake from its last heartbeat, but the beats had no read outside
// this package, so the map's workforce read could not judge Codex seats
// (which beat but read no mail). A Claude beat is keyed by its sidebar
// thread, a Codex beat by its bare session; a sidebar with two transcripts
// keeps the newest. Control: a thread with no time is left out.
func TestLastBeatsKeyBySidebarElseThread(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "s.json"))
	at := time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC)
	if err := store.Update(func(st *State) error {
		st.Threads = map[string]Thread{
			"claude/t1": {Thread: "t1", Vendor: "claude", Sidebar: "local_a", At: at},
			"claude/t2": {Thread: "t2", Vendor: "claude", Sidebar: "local_a", At: at.Add(time.Minute)},
			"codex/01a": {Thread: "01a", Vendor: "codex", At: at.Add(-time.Hour)},
			"codex/0":   {Thread: "0zero", Vendor: "codex"},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(NewRecorder(store, DefaultConfig()), DefaultConfig(), nil, nil)
	got, err := h.LastBeats(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || !got["local_a"].Equal(at.Add(time.Minute)) || !got["01a"].Equal(at.Add(-time.Hour)) {
		t.Fatalf("%v", got)
	}
}
