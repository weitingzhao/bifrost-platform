package agentthreads

import (
	"net/http"
	"sort"
	"time"
)

// Manifest is the hooks and skills one session last reported (names only),
// with the time each name was first seen in this session. The brief compares
// the lists with what main should give each harness, and first seen with when
// a name landed on main, to say whether a service has reached each line and how
// long it took (services-current). Lists come with session_start and, from
// thread-heartbeat at infra 0a2c7463 on, with any turn_start where they changed.
type Manifest struct {
	// Hooks and Skills: null until a beat carried that list, [] for none.
	Hooks      []string  `json:"hooks"`
	Skills     []string  `json:"skills"`
	ReportedAt time.Time `json:"reported_at"`
	// FirstSeen is keyed "hook:<name>" or "skill:<name>". A name that left the
	// list keeps its entry, so a name that comes back keeps its first sighting.
	FirstSeen map[string]time.Time `json:"first_seen,omitempty"`
	// SkillVersions is each skill's version mark as last reported ("v6 12-04";
	// skills without a mark are absent); Checkouts each workspace checkout's
	// 12-hex HEAD, read at CheckoutsAt. Absent until a beat carried them.
	SkillVersions map[string]string `json:"skill_versions,omitempty"`
	Checkouts     map[string]string `json:"checkouts,omitempty"`
	CheckoutsAt   *time.Time        `json:"checkouts_at,omitempty"`
}

// maxFirstSeen bounds FirstSeen (32 hooks and 48 skills per list, room for
// names that came and went); past it the oldest sightings of names no longer
// listed go first.
const maxFirstSeen = 160

// applyManifest folds the lists a stored beat carried into the thread row. A
// list the beat did not carry (nil, or dropped by its check) leaves the last one.
func (t *Thread) applyManifest(b Beat, at time.Time) {
	if b.Hooks == nil && b.Skills == nil && b.SkillVersions == nil && b.Checkouts == nil {
		return
	}
	m := t.Manifest
	if m == nil {
		m = &Manifest{}
	}
	if m.FirstSeen == nil {
		m.FirstSeen = map[string]time.Time{}
	}
	if b.Hooks != nil {
		m.Hooks = append([]string{}, b.Hooks...)
		for _, h := range b.Hooks {
			if _, ok := m.FirstSeen["hook:"+h]; !ok {
				m.FirstSeen["hook:"+h] = at
			}
		}
	}
	if b.Skills != nil {
		m.Skills = append([]string{}, b.Skills...)
		for _, s := range b.Skills {
			if _, ok := m.FirstSeen["skill:"+s]; !ok {
				m.FirstSeen["skill:"+s] = at
			}
		}
	}
	if b.SkillVersions != nil {
		m.SkillVersions = b.SkillVersions
	}
	if b.Checkouts != nil {
		m.Checkouts = b.Checkouts
		ts := at
		m.CheckoutsAt = &ts
	}
	m.ReportedAt = at
	m.trim()
	t.Manifest = m
}

// trim drops the oldest sightings of names no longer listed until FirstSeen
// fits maxFirstSeen; names still listed are never dropped.
func (m *Manifest) trim() {
	if len(m.FirstSeen) <= maxFirstSeen {
		return
	}
	listed := map[string]bool{}
	for _, h := range m.Hooks {
		listed["hook:"+h] = true
	}
	for _, s := range m.Skills {
		listed["skill:"+s] = true
	}
	gone := make([]string, 0, len(m.FirstSeen))
	for k := range m.FirstSeen {
		if !listed[k] {
			gone = append(gone, k)
		}
	}
	sort.Slice(gone, func(i, j int) bool { return m.FirstSeen[gone[i]].Before(m.FirstSeen[gone[j]]) })
	for _, k := range gone {
		if len(m.FirstSeen) <= maxFirstSeen {
			return
		}
		delete(m.FirstSeen, k)
	}
}

// sessionManifestView is one row of GET /api/v1/agent/sessions/manifests.
type sessionManifestView struct {
	// Session is named as the MCP overview names it: the desktop thread
	// (local_...) for a Claude session that sends one, else the harness's own id.
	Session string `json:"session"`
	// Thread and Sidebar are both ids the session goes by (the harness's own
	// and the desktop thread's); the MCP overview names a Codex session by
	// either, so a reader matches on any of the three.
	Thread  string `json:"thread"`
	Sidebar string `json:"sidebar,omitempty"`
	Harness string `json:"harness"`
	Host    string `json:"host"`
	Manifest
}

func manifestSession(t Thread) string {
	if t.Vendor == "claude" && t.Sidebar != "" {
		return t.Sidebar
	}
	return t.Thread
}

// HandleManifests is GET /api/v1/agent/sessions/manifests (viewer): each
// session's last hook and skill lists with each name's first sighting, names
// only, for the brief's services-current; sessions that never sent a list are
// left out. When two rows name the same session the later report wins.
func (h *Handler) HandleManifests(w http.ResponseWriter, r *http.Request) {
	st, err := h.rec.State()
	if err != nil {
		h.unavailable(w, r, err)
		return
	}
	by := map[string]sessionManifestView{}
	for _, t := range st.Threads {
		if t.Manifest == nil {
			continue
		}
		v := sessionManifestView{Session: manifestSession(t), Thread: t.Thread, Sidebar: t.Sidebar, Harness: t.Vendor, Host: t.Host, Manifest: *t.Manifest}
		k := v.Harness + "/" + v.Session
		if prev, ok := by[k]; ok && !prev.ReportedAt.Before(v.ReportedAt) {
			continue
		}
		by[k] = v
	}
	out := make([]sessionManifestView, 0, len(by))
	for _, v := range by {
		out = append(out, v)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ReportedAt.After(out[j].ReportedAt) })
	writeJSON(w, http.StatusOK, map[string]any{"generated_at": h.now().UTC(), "sessions": out})
}
