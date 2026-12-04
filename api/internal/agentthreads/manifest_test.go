package agentthreads

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-12-04, brief services-current: whether a skill or hook has reached each session, and how long it took,
// read "not measured" because lists were kept per host, not per session, with no first sighting.

func TestManifestPerSessionWithFirstSighting(t *testing.T) {
	var st State
	t1 := t0.Add(time.Hour)
	b := hookBeat(t, SessionStart, 1, []string{"seat-card"})
	b.Skills = []string{"phase-execution"}
	b.normalizeSkills()
	st.Apply(b, t0)
	b2 := hookBeat(t, TurnStart, 2, []string{"seat-card", "thread-heartbeat"})
	st.Apply(b2, t1)
	m := st.Threads[Key("codex", "h1")].Manifest
	if m == nil || strings.Join(m.Hooks, ",") != "seat-card,thread-heartbeat" || strings.Join(m.Skills, ",") != "phase-execution" {
		t.Fatalf("latest hooks, skills kept when the turn_start carried none: %+v", m)
	}
	if !m.FirstSeen["hook:seat-card"].Equal(t0) || !m.FirstSeen["hook:thread-heartbeat"].Equal(t1) || !m.FirstSeen["skill:phase-execution"].Equal(t0) {
		t.Fatalf("each name keeps its first sighting: %+v", m.FirstSeen)
	}
	if !m.ReportedAt.Equal(t1) {
		t.Fatalf("reported at the last list: %v", m.ReportedAt)
	}
}

func TestManifestUntouchedByBeatsWithoutLists(t *testing.T) {
	var st State
	st.Apply(hookBeat(t, TurnStart, 1, nil), t0)
	if st.Threads[Key("codex", "h1")].Manifest != nil {
		t.Fatal("no list, no manifest (an older client)")
	}
}

func TestManifestTrimKeepsListedNames(t *testing.T) {
	m := &Manifest{Hooks: []string{"keep"}, FirstSeen: map[string]time.Time{"hook:keep": t0}}
	for i := 0; i < maxFirstSeen+10; i++ {
		m.FirstSeen["skill:gone"+strings.Repeat("x", i)] = t0.Add(time.Duration(i+1) * time.Minute)
	}
	m.trim()
	if len(m.FirstSeen) != maxFirstSeen {
		t.Fatalf("trimmed to the cap: %d", len(m.FirstSeen))
	}
	if _, ok := m.FirstSeen["hook:keep"]; !ok {
		t.Fatal("a listed name is never trimmed, however old")
	}
	if _, ok := m.FirstSeen["skill:gone"]; ok {
		t.Fatal("the oldest unlisted sighting goes first")
	}
}

func TestManifestListed(t *testing.T) {
	var st State
	st.Apply(hookBeat(t, SessionStart, 1, []string{"seat-card"}), t0)
	raw, err := json.Marshal(st.Threads[Key("codex", "h1")].Manifest)
	if err != nil || !strings.Contains(string(raw), `"first_seen":{"hook:seat-card"`) {
		t.Fatalf("listed with first_seen: %s %v", raw, err)
	}
}
