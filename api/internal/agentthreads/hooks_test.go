package agentthreads

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// MCP plan J, Station page (2026-12-03): which hooks each harness runs on each host was known only on the
// machines; the session_start beat now carries the names and the platform keeps the latest per host and vendor.

func hookBeat(t *testing.T, ev Event, seq uint64, hooks []string) Beat {
	t.Helper()
	b := Beat{Thread: "h1", Vendor: "codex", Host: "mini-01", Event: ev, TurnID: "turn-1", Seq: seq, Hooks: hooks}
	if ev == SessionStart {
		b.Reason = "startup"
	}
	if err := b.Validate(); err != nil {
		t.Fatal(err)
	}
	return b
}

func TestHooksKeptFromSessionStartNormalized(t *testing.T) {
	var st State
	st.Apply(hookBeat(t, SessionStart, 1, []string{"seat-card", "codex-stop:untrusted", "seat-card"}), t0)
	got := st.HookSets["mini-01/codex"]
	if strings.Join(got.Hooks, ",") != "codex-stop:untrusted,seat-card" || !got.ReportedAt.Equal(t0) {
		t.Fatalf("deduped and sorted, with the report time: %+v", got)
	}
}

func TestHooksOverLimitOrBadNameDroppedBeatKept(t *testing.T) {
	var st State
	many := make([]string, 33)
	for i := range many {
		many[i] = "h" + string(rune('a'+i%26)) + strings.Repeat("x", i)
	}
	for i, hooks := range [][]string{many, {"Bad Name"}, {strings.Repeat("a", 65)}} {
		b := hookBeat(t, SessionStart, uint64(i+1), hooks)
		if b.Hooks != nil || !b.hooksDropped {
			t.Fatalf("case %d: the list is dropped", i)
		}
		if !st.Apply(b, t0) {
			t.Fatalf("case %d: the beat itself is still stored", i)
		}
	}
	if st.HooksDropped != 3 || len(st.HookSets) != 0 {
		t.Fatalf("three lists dropped and counted: %d %+v", st.HooksDropped, st.HookSets)
	}
}

// 2026-12-04: thread-heartbeat (infra 0a2c7463) re-sends the lists on a turn_start when they changed, so a
// long-lived session reports a new hook; a turn_start's lists are kept like a session_start's.
func TestHooksKeptFromTurnStartAndOptional(t *testing.T) {
	var st State
	st.Apply(hookBeat(t, SessionStart, 1, nil), t0)
	if len(st.HookSets) != 0 || st.HooksDropped != 0 {
		t.Fatalf("an old client sends no list and nothing is kept: %+v", st.HookSets)
	}
	st.Apply(hookBeat(t, TurnStart, 2, []string{"seat-card"}), t0)
	if strings.Join(st.HookSets["mini-01/codex"].Hooks, ",") != "seat-card" {
		t.Fatalf("a turn_start's list is kept: %+v", st.HookSets)
	}
}

func TestHooksReadMarksStale(t *testing.T) {
	r := newRig(t, filepath.Join(t.TempDir(), "state.json"))
	r.rec.Record(hookBeat(t, SessionStart, 1, []string{"seat-card"}))
	if err := r.rec.Flush(); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(r.rec, DefaultConfig(), nil, nil)
	h.now = func() time.Time { return t0.Add(31 * 24 * time.Hour) }
	w := httptest.NewRecorder()
	h.HandleHooks(w, httptest.NewRequest("GET", "/api/v1/agent/hosts/hooks", nil))
	var out struct {
		Hosts []hookSetView `json:"hosts"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || len(out.Hosts) != 1 || !out.Hosts[0].Stale || out.Hosts[0].Hooks[0] != "seat-card" {
		t.Fatalf("a set older than 30 days reads stale: %s", w.Body.String())
	}
}

// Review on 36122f70: a client that removed every hook sends hooks: []; that must clear the old set.
func TestHooksEmptyListClearsOldSet(t *testing.T) {
	var st State
	st.Apply(hookBeat(t, SessionStart, 1, []string{"a"}), t0)
	st.Apply(hookBeat(t, SessionStart, 2, []string{}), t0.Add(time.Minute))
	if got := st.HookSets["mini-01/codex"].Hooks; got == nil || len(got) != 0 {
		t.Fatalf("an empty list replaces the old one: %#v", got)
	}
}
