package agentthreads

import (
	"context"
	"net/http/httptest"
	"path/filepath"
	"strings"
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

// Origin: 2026-12-03, UI line's letter: a seat's side sessions were not in
// the workforce read, so Crew could not show who works in a department. The
// beat now names the thread that started it; Spawned lists those threads,
// one per sidebar from its newest session, and leaves out threads that named
// no opener or were last heard before the window. Control: local_b (no
// opener) and local_old (heard before since) are left out.
func TestSpawnedListsSideThreadsOncePerSidebar(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "s.json"))
	at := time.Date(2026, 12, 3, 6, 0, 0, 0, time.UTC)
	if err := store.Update(func(st *State) error {
		st.Threads = map[string]Thread{
			"claude/t1": {Thread: "t1", Vendor: "claude", Sidebar: "local_a", SpawnedFrom: "local_p", Title: "old", At: at},
			"claude/t2": {Thread: "t2", Vendor: "claude", Sidebar: "local_a", SpawnedFrom: "local_p", Title: "ui-console", At: at.Add(time.Minute)},
			"claude/t3": {Thread: "t3", Vendor: "claude", Sidebar: "local_b", At: at},
			"claude/t4": {Thread: "t4", Vendor: "claude", Sidebar: "local_old", SpawnedFrom: "local_p", At: at.Add(-48 * time.Hour)},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(NewRecorder(store, DefaultConfig()), DefaultConfig(), nil, nil)
	got, err := h.Spawned(context.Background(), at.Add(-24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Sidebar != "local_a" || got[0].SpawnedFrom != "local_p" || got[0].Title != "ui-console" || !got[0].LastBeat.Equal(at.Add(time.Minute)) {
		t.Fatalf("%+v", got)
	}
}

// Origin: 2026-12-05, coordination line's letter: on PROD the side
// sessions' last_beat read 9 to 15 hours old while they worked, because
// LastBeat came only from the session that sent spawned_from, and a session
// resumed or compacted into a new one does not send it again. LastBeat and
// Title are now the sidebar's newest over all its sessions. Control: before
// the fix local_a read the opener session's beat (two days old) and was left
// out of the window.
func TestSpawnedLastBeatIsTheSidebarsNewest(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "s.json"))
	at := time.Date(2026, 12, 5, 16, 0, 0, 0, time.UTC)
	if err := store.Update(func(st *State) error {
		st.Threads = map[string]Thread{
			"claude/t1": {Thread: "t1", Vendor: "claude", Sidebar: "local_a", SpawnedFrom: "local_p", Title: "first", At: at.Add(-48 * time.Hour)},
			"claude/t2": {Thread: "t2", Vendor: "claude", Sidebar: "local_a", Title: "resumed", At: at},
			"claude/t3": {Thread: "t3", Vendor: "claude", Sidebar: "local_a", At: at.Add(-time.Hour)},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(NewRecorder(store, DefaultConfig()), DefaultConfig(), nil, nil)
	got, err := h.Spawned(context.Background(), at.Add(-24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].SpawnedFrom != "local_p" || got[0].Title != "resumed" || !got[0].LastBeat.Equal(at) {
		t.Fatalf("%+v", got)
	}
}

// Origin: same letter. A beat's spawned_from that fails the thread-id rule,
// or names the beat's own sidebar, is dropped instead of refusing the beat.
// Control: a well-formed opener is kept.
func TestSpawnedFromThatDoesNotFitIsDropped(t *testing.T) {
	for _, c := range []struct{ in, want string }{{"local_p", "local_p"}, {"has space", ""}, {"local_a", ""}, {"", ""}} {
		b := Beat{Thread: "t1", Vendor: "claude", Host: "macpro", Event: TurnStart, TurnID: "u1", Seq: 1, Sidebar: "local_a", SpawnedFrom: c.in}
		if err := b.Validate(); err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		if b.SpawnedFrom != c.want {
			t.Fatalf("%q: got %q", c.in, b.SpawnedFrom)
		}
	}
}

// Origin: same letter. A posted beat's spawned_from is kept on the thread
// and survives a later beat that does not send it (a side beat or an old
// client), so Spawned still reads it. Control: the thread without one is
// not listed.
func TestPostedSpawnedFromIsKeptAcrossBeats(t *testing.T) {
	rec := NewRecorder(NewStore(""), DefaultConfig())
	h := NewHandler(rec, DefaultConfig(), nil, nil)
	for _, b := range []Beat{
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: TurnStart, TurnID: "t1", Seq: 1, Sidebar: "local_kid", SpawnedFrom: "local_lead"},
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: BeforeTool, Tool: "Bash", TurnID: "t1", Seq: 2, Sidebar: "local_kid"},
		{Thread: "s2", Vendor: "claude", Host: "mbp", Event: TurnStart, TurnID: "t1", Seq: 1, Sidebar: "local_lead"},
	} {
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		rec.Record(b)
	}
	if err := rec.Flush(); err != nil {
		t.Fatal(err)
	}
	got, err := h.Spawned(context.Background(), time.Time{})
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 1 || got[0].Sidebar != "local_kid" || got[0].SpawnedFrom != "local_lead" {
		t.Fatalf("%+v", got)
	}
}

// Origin: 2026-12-04, UI line's letter: the Owner knows a seat by the title
// its desktop sidebar shows, and the workforce named seats only by id.
// Titles keys each session like LastBeats and keeps the title of its newest
// titled beat; a newer beat with no title keeps the older title, and a
// session that never sent one is left out. Control: local_a keeps "1 Foundation"
// over the older "old".
func TestTitlesKeepTheNewestTitledBeat(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "s.json"))
	at := time.Date(2026, 12, 4, 1, 0, 0, 0, time.UTC)
	if err := store.Update(func(st *State) error {
		st.Threads = map[string]Thread{
			"claude/t1": {Thread: "t1", Vendor: "claude", Sidebar: "local_a", Title: "old", At: at},
			"claude/t2": {Thread: "t2", Vendor: "claude", Sidebar: "local_a", Title: "1 Foundation", At: at.Add(time.Minute)},
			"claude/t3": {Thread: "t3", Vendor: "claude", Sidebar: "local_a", At: at.Add(2 * time.Minute)},
			"codex/c1":  {Thread: "c1", Vendor: "codex", Title: "plan", At: at},
			"claude/t4": {Thread: "t4", Vendor: "claude", Sidebar: "local_b", At: at},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(NewRecorder(store, DefaultConfig()), DefaultConfig(), nil, nil)
	got, err := h.Titles(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 || got["local_a"] != "1 Foundation" || got["c1"] != "plan" {
		t.Fatalf("%v", got)
	}
}

// Origin: 2026-12-04, UI line's letter: Crew could join the workforce with
// the thread list only by title, which breaks on a rename or a duplicate;
// the list does not show the sidebar. Sessions keys each session like
// LastBeats and names its harness sessions, newest beat first. Control: a
// codex session with no sidebar is keyed by its own thread.
func TestSessionsNameEachKeysHarnessSessionsNewestFirst(t *testing.T) {
	store := NewStore(filepath.Join(t.TempDir(), "s.json"))
	at := time.Date(2026, 12, 4, 2, 0, 0, 0, time.UTC)
	if err := store.Update(func(st *State) error {
		st.Threads = map[string]Thread{
			"claude/t1": {Thread: "t1", Vendor: "claude", Sidebar: "local_a", At: at},
			"claude/t2": {Thread: "t2", Vendor: "claude", Sidebar: "local_a", At: at.Add(time.Minute)},
			"codex/c1":  {Thread: "c1", Vendor: "codex", At: at},
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(NewRecorder(store, DefaultConfig()), DefaultConfig(), nil, nil)
	got, err := h.Sessions(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	a := got["local_a"]
	if len(got) != 2 || len(a) != 2 || a[0].Thread != "t2" || a[1].Thread != "t1" || a[0].Vendor != "claude" || len(got["c1"]) != 1 {
		t.Fatalf("%+v", got)
	}
}

// Origin: 2026-12-04, the workshop's letter: the heartbeat hook sends model
// and harness_version on session_start and turn_start, and Crew's badges
// show them from the thread list. They are kept across beats that leave
// them out and listed as sent; a value that does not fit is dropped, never
// a refused beat. Control: a well-formed model is kept.
func TestModelAndHarnessVersionAreKeptAndListed(t *testing.T) {
	for _, c := range []struct{ in, want string }{{"claude-opus-5-5", "claude-opus-5-5"}, {"has space", ""}, {"", ""}} {
		b := Beat{Thread: "t1", Vendor: "claude", Host: "macpro", Event: TurnStart, TurnID: "u1", Seq: 1, Model: c.in, HarnessVersion: c.in}
		if err := b.Validate(); err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		if b.Model != c.want || b.HarnessVersion != c.want {
			t.Fatalf("%q: got %q %q", c.in, b.Model, b.HarnessVersion)
		}
	}
	rec := NewRecorder(NewStore(""), DefaultConfig())
	h := NewHandler(rec, DefaultConfig(), nil, nil)
	for _, b := range []Beat{
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: TurnStart, TurnID: "t1", Seq: 1, Model: "claude-opus-5-5", HarnessVersion: "2.1.334"},
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: BeforeTool, Tool: "Bash", TurnID: "t1", Seq: 2},
	} {
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		rec.Record(b)
	}
	if err := rec.Flush(); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	h.HandleList(w, httptest.NewRequest("GET", "/api/v1/agent/threads", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"model":"claude-opus-5-5"`) || !strings.Contains(w.Body.String(), `"harness_version":"2.1.334"`) {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
}

// Origin: 2026-12-07, 8-4-cadence's letter m_01M97EQD2RJYKTB9PZG9H6KVYZ: the
// board header shows the seat's thread's maker, model and effort, and no
// thread reported effort. effort is kept across beats that leave it out and
// listed as last sent; a value outside low/medium/high/xhigh/max is dropped,
// never a refused beat. Control: "high" is kept.
func TestEffortIsKeptAndListed(t *testing.T) {
	for _, c := range []struct{ in, want string }{{"high", "high"}, {" xhigh ", "xhigh"}, {"turbo", ""}, {"", ""}} {
		b := Beat{Thread: "t1", Vendor: "claude", Host: "macpro", Event: TurnStart, TurnID: "u1", Seq: 1, Effort: c.in}
		if err := b.Validate(); err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		if b.Effort != c.want {
			t.Fatalf("%q: got %q", c.in, b.Effort)
		}
	}
	rec := NewRecorder(NewStore(""), DefaultConfig())
	h := NewHandler(rec, DefaultConfig(), nil, nil)
	for _, b := range []Beat{
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: TurnStart, TurnID: "t1", Seq: 1, Effort: "medium"},
		{Thread: "s1", Vendor: "claude", Host: "mbp", Event: BeforeTool, Tool: "Bash", TurnID: "t1", Seq: 2},
	} {
		if err := b.Validate(); err != nil {
			t.Fatal(err)
		}
		rec.Record(b)
	}
	if err := rec.Flush(); err != nil {
		t.Fatal(err)
	}
	w := httptest.NewRecorder()
	h.HandleList(w, httptest.NewRequest("GET", "/api/v1/agent/threads", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), `"effort":"medium"`) {
		t.Fatalf("%d %s", w.Code, w.Body.String())
	}
}
