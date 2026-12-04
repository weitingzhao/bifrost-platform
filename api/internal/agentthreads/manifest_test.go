package agentthreads

import (
	"encoding/json"
	"net/http/httptest"
	"path/filepath"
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

// The brief joins these rows to the MCP overview by session: a Claude session by its desktop thread, a Codex one by
// its own id. Control: a session that never sent a list is left out.
func TestManifestsServedBySessionAsTheOverviewNamesIt(t *testing.T) {
	r := newRig(t, filepath.Join(t.TempDir(), "state.json"))
	b := hookBeat(t, SessionStart, 1, []string{"seat-card"})
	r.rec.Record(b)
	c := Beat{Thread: "c1", Vendor: "claude", Host: "mbp", Event: SessionStart, Reason: "startup", TurnID: "t", Seq: 1, Sidebar: "local_abc", Skills: []string{"phase-execution"}}
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	r.rec.Record(c)
	quiet := Beat{Thread: "q1", Vendor: "claude", Host: "mbp", Event: TurnStart, TurnID: "t", Seq: 1}
	if err := quiet.Validate(); err != nil {
		t.Fatal(err)
	}
	r.rec.Record(quiet)
	if err := r.rec.Flush(); err != nil {
		t.Fatal(err)
	}
	h := NewHandler(r.rec, DefaultConfig(), nil, nil)
	w := httptest.NewRecorder()
	h.HandleManifests(w, httptest.NewRequest("GET", "/api/v1/agent/sessions/manifests", nil))
	var out struct {
		Sessions []sessionManifestView `json:"sessions"`
	}
	if err := json.Unmarshal(w.Body.Bytes(), &out); err != nil || len(out.Sessions) != 2 {
		t.Fatalf("two sessions sent lists: %s", w.Body.String())
	}
	got := map[string]string{}
	for _, s := range out.Sessions {
		got[s.Session] = s.Harness
	}
	if got["local_abc"] != "claude" || got["h1"] != "codex" {
		t.Fatalf("claude by its desktop thread, codex by its own id: %v", got)
	}
	// 2026-12-04, PROD: the overview named a Codex session by its desktop thread, so rows carry both ids.
	for _, s := range out.Sessions {
		if s.Session == "local_abc" && (s.Thread != "c1" || s.Sidebar != "local_abc") {
			t.Fatalf("both ids served: %+v", s)
		}
	}
}

// 2026-12-04, station's letter (services-reach: is a session reading a stale skill, how far do the shared
// checkouts lag main): skill_versions and checkouts ride with the lists and are kept on the manifest; a map that
// breaks its check is dropped and counted, the beat still taken. Control: a later beat without them keeps them.
func TestManifestKeepsSkillVersionsAndCheckouts(t *testing.T) {
	var st State
	b := hookBeat(t, SessionStart, 1, []string{"seat-card"})
	b.SkillVersions = map[string]string{"progress-blocks": "v6 12-04"}
	b.Checkouts = map[string]string{"bifrost-platform": "9731b46e2ea6", "bifrost-trade-infra": "87150fc7aaaa"}
	if err := b.Validate(); err != nil {
		t.Fatal(err)
	}
	st.Apply(b, t0)
	b2 := hookBeat(t, TurnStart, 2, []string{"seat-card"})
	b2.SkillVersions = map[string]string{"progress-blocks": "version six"}
	b2.Checkouts = map[string]string{"bifrost-platform": "9731b46e2ea6ZZ"}
	if err := b2.Validate(); err != nil {
		t.Fatal(err)
	}
	if b2.SkillVersions != nil || b2.Checkouts != nil {
		t.Fatalf("bad maps dropped: %+v %+v", b2.SkillVersions, b2.Checkouts)
	}
	st.Apply(b2, t0.Add(time.Minute))
	m := st.Threads[Key("codex", "h1")].Manifest
	if m.SkillVersions["progress-blocks"] != "v6 12-04" || m.Checkouts["bifrost-trade-infra"] != "87150fc7aaaa" || m.CheckoutsAt == nil || !m.CheckoutsAt.Equal(t0) {
		t.Fatalf("kept from the first beat: %+v", m)
	}
	if st.VersionsDropped != 1 || st.CheckoutsDropped != 1 {
		t.Fatalf("drops counted: %d %d", st.VersionsDropped, st.CheckoutsDropped)
	}
	raw, _ := json.Marshal(sessionManifestView{Session: "s", Harness: "codex", Manifest: *m})
	if !strings.Contains(string(raw), `"skill_versions":{"progress-blocks":"v6 12-04"}`) || !strings.Contains(string(raw), `"checkouts_at"`) {
		t.Fatalf("served: %s", raw)
	}
	many := map[string]string{}
	for i := 0; i < 17; i++ {
		many[strings.Repeat("a", i+1)] = "0123456789ab"
	}
	if out, dropped := normalizeMap(many, maxCheckouts, checkoutRe); out != nil || !dropped {
		t.Fatal("over 16 checkouts dropped")
	}
}
