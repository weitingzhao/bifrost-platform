package agentthreads

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/actuation"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
)

// Auditor records a rejected thread-key write. *actuation.AuditLog satisfies it.
type Auditor interface {
	Record(r *http.Request, action, target, status, detail string)
}

// Handler serves the thread and host heartbeats and the list.
type Handler struct {
	rec    *Recorder
	cfg    Config
	titles TitlesFunc
	audit  Auditor
	now    func() time.Time
	// works is the runtime's external work, read for each session's binding
	// (R5:5.5-12 §3.1); without UseWorks every session's binding is unknown.
	works workCache
	// accounts names each session's billing account from the seat roster;
	// without UseAccounts every account is unmeasured.
	accounts AccountsFunc
}

// AccountsFunc returns the seat roster's billing account by session as the
// roster writes sessions: a Claude sidebar id (local_...) or a Codex
// session id.
type AccountsFunc func() map[string]string

// UseAccounts wires the seat roster's accounts into the list.
func (h *Handler) UseAccounts(read AccountsFunc) { h.accounts = read }

// SeatRow is one seat roster row as AccountsBySession reads it: the thread
// it names, its billing account, and whether the seat is reached only
// through its liaison.
type SeatRow struct {
	Thread  string
	Account string
	Liaison bool
}

// AccountsBySession is the roster's account by session (charters/seats.yaml,
// account). A liaison seat names no session of its own; a session two rows
// give different accounts is left out, since the roster does not say which.
func AccountsBySession(rows []SeatRow) map[string]string {
	out := map[string]string{}
	split := map[string]bool{}
	for _, r := range rows {
		session := strings.TrimPrefix(r.Thread, "thread:")
		if r.Account == "" || r.Liaison || session == "" || session == r.Thread {
			continue
		}
		if a, ok := out[session]; ok && a != r.Account {
			split[session] = true
		}
		out[session] = r.Account
	}
	for session := range split {
		delete(out, session)
	}
	return out
}

// accountOf is the roster's account for a session: by its own id, then its
// sidebar thread. An account is "<harness>@<host>"; one whose harness is not
// the session's vendor is not this session's, so a Codex run started from a
// Claude thread (it inherits the thread's sidebar id) is not billed to the
// Claude account (audit 2026-12-04: 7 Codex sessions read claude@macpro).
func accountOf(accounts map[string]string, t Thread) string {
	for _, k := range []string{t.Thread, t.Session, t.Sidebar} {
		a := accounts[k]
		if k == "" || a == "" {
			continue
		}
		if h, _, ok := strings.Cut(a, "@"); ok && t.Vendor != "" && h != t.Vendor {
			continue
		}
		return a
	}
	return ""
}

// UseWorks wires the runtime's external work into the list and the session
// counts (§3.1, §3.2).
func (h *Handler) UseWorks(read WorksFunc) { h.works = workCache{read: read} }

func NewHandler(rec *Recorder, cfg Config, titles TitlesFunc, audit Auditor) *Handler {
	return &Handler{rec: rec, cfg: cfg, titles: titles, audit: audit, now: time.Now}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// HandleBeat is POST /api/v1/agent/threads/heartbeat (reporter): one session
// reports one of its own events.
// wall: lineage.thread-beat law: LAW-10 三 reviewed: 2026-12-02 guards: a heartbeat for another thread, a stale one, too frequent, or oversized revoke: when heartbeats come from the bus basis: wall_blocks
func (h *Handler) HandleBeat(w http.ResponseWriter, r *http.Request) {
	var b Beat
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body: " + err.Error()})
		return
	}
	if err := b.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if !h.collectorHost(w, r, b.Host) {
		return
	}
	p := actuation.PrincipalFromContext(r.Context())
	if host, ok := actuation.CollectorHost(p); ok {
		b.boundHost = host
	}
	b.tokenKind = tokenKind(p)
	if actuation.IsCollector(p) && (b.titlePresent || b.Title != "") {
		// Titles stay on the reporter's path (R5:5.5-12 C10): a collector's
		// beat stores none, so its list never carries one.
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "a collector's heartbeat carries no title"})
		return
	}
	dec, err := h.rec.Admit(b)
	if err != nil {
		switch {
		case errors.Is(err, ErrUnknownKey):
			if h.audit != nil {
				h.audit.Record(r, "agent_thread.key_rejected", Key(b.Vendor, b.Thread), "denied", "unknown key")
			}
			wallrefusal.Mark(r.Context(), "lineage.thread-beat")
			writeJSON(w, http.StatusConflict, map[string]string{"error": "unknown key"})
			return
		case errors.Is(err, ErrOlderTurn):
			wallrefusal.Mark(r.Context(), "lineage.thread-beat")
			writeJSON(w, http.StatusConflict, map[string]string{"error": "older turn refused"})
			return
		case errors.Is(err, ErrThreadFull):
			wallrefusal.Mark(r.Context(), "lineage.thread-beat")
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": ErrThreadFull.Error()})
			return
		case errors.Is(err, ErrOtherHost):
			// Another host's thread under the same id (R5:5.5-12 §1.4): not
			// changed, whatever key the beat holds. The audit names the token,
			// not the other host.
			if h.audit != nil {
				h.audit.Record(r, "agent_thread.host_rejected", p.Name, "denied", "a collector updates only its own host's threads")
			}
			wallrefusal.Mark(r.Context(), "lineage.thread-beat")
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "a collector token reports only for its own host's threads"})
			return
		}
		h.unavailable(w, r, err)
		return
	}
	body := map[string]any{"ok": true}
	if dec.Ignored {
		body["ignored"] = true
	} else {
		countSkill(b)
	}
	if dec.Key != "" {
		body["thread_key"] = dec.Key
	}
	writeJSON(w, http.StatusAccepted, body)
}

// HandleHost is POST /api/v1/agent/hosts/heartbeat (reporter): one machine
// reports its hook wiring and whether the reporter token is readable.
// wall: lineage.host-beat law: LAW-10 三 reviewed: 2026-12-02 guards: a host heartbeat too frequent or oversized revoke: when heartbeats come from the bus basis: wall_blocks
func (h *Handler) HandleHost(w http.ResponseWriter, r *http.Request) {
	var b HostBeat
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4096)).Decode(&b); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "body: " + err.Error()})
		return
	}
	if err := b.Validate(); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if !h.collectorHost(w, r, b.Host) {
		return
	}
	if err := h.rec.RecordHost(b); err != nil {
		if errors.Is(err, ErrHostFull) {
			wallrefusal.Mark(r.Context(), "lineage.host-beat")
			writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": ErrHostFull.Error()})
			return
		}
		h.unavailable(w, r, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"ok": true})
}

type listResponse struct {
	GeneratedAt          time.Time  `json:"generated_at"`
	SilentAfterSeconds   int64      `json:"silent_after_seconds"`
	ToolGraceSeconds     int64      `json:"tool_grace_seconds"`
	HostLostAfterSeconds int64      `json:"host_lost_after_seconds"`
	Threads              []View     `json:"threads"`
	Hosts                []HostView `json:"hosts"`
	// ThreadsRefused and LastThreadRefusal are the capacity gap. The refused
	// threads themselves are not in Threads.
	ThreadsRefused    int       `json:"threads_refused"`
	LastThreadRefusal time.Time `json:"last_thread_refusal,omitempty"`
}

// tokenKind is the kind of token a beat came with (§3.3, written by the
// server): collector, or the principal's role.
func tokenKind(p actuation.Principal) string {
	if actuation.IsCollector(p) {
		return "collector"
	}
	return string(p.Role)
}

// filters are the list's ?sidebar= and ?session= (§3.3, for §5's check at
// hand-in): the rows of that desktop thread, or of that vendor session id
// (an old client's: its thread id). Both given, a row matches both. Many
// sessions may share one sidebar (design §12 D6: a session started inside
// another inherits its sidebar), so each row is its own.
type filters struct{ sidebar, session string }

func readFilters(r *http.Request) (filters, error) {
	q := r.URL.Query()
	f := filters{sidebar: q.Get("sidebar"), session: q.Get("session")}
	for name, v := range map[string]string{"sidebar": f.sidebar, "session": f.session} {
		if _, given := q[name]; given && !idRe.MatchString(v) {
			return f, fmt.Errorf("%s: want 1-128 of [A-Za-z0-9._:-]", name)
		}
	}
	return f, nil
}

func (f filters) keep(t Thread) bool {
	session, _ := sessionKey(t.Thread, t.Session, t.Epoch)
	return (f.sidebar == "" || t.Sidebar == f.sidebar) && (f.session == "" || session == f.session)
}

// project lists st's rows that f keeps, each with its session's binding.
func (h *Handler) project(r *http.Request, cfg Config, st State, f filters, now time.Time) []View {
	w := h.works.get(r.Context(), now)
	var accounts map[string]string
	if h.accounts != nil {
		accounts = h.accounts()
	}
	views := cfg.Views(st, now)
	out := make([]View, 0, len(views))
	for _, v := range views {
		if !f.keep(v.Thread) {
			continue
		}
		b, note := w.bind(v.Thread)
		v.Binding, v.ServerNote = &b, note
		v.Account = accountOf(accounts, v.Thread)
		out = append(out, v)
	}
	return out
}

// SessionCoverage is the plan view's coverage.sessions (§3.2): the retained
// sessions counted by binding, one per key.
func (h *Handler) SessionCoverage(ctx context.Context) (SessionCounts, error) {
	st, err := h.rec.State()
	if err != nil {
		return SessionCounts{}, err
	}
	return h.cfg.sessionCounts(st, h.works.get(ctx, h.now().UTC())), nil
}

// collectorHost holds a collector token to the host its name binds it to
// (R5:5.5-12 §1.4): a beat naming another host is refused 403 and audited,
// as a key not held is (HandleBeat). Any other token passes: it reports for
// whichever host it names, as before.
// wall: lineage.collector-host law: LAW-5 四 reviewed: 2026-12-02 guards: a collector reporting a host other than its own revoke: when collectors have their own listener basis: wall_blocks
func (h *Handler) collectorHost(w http.ResponseWriter, r *http.Request, named string) bool {
	p := actuation.PrincipalFromContext(r.Context())
	if !actuation.IsCollector(p) {
		return true
	}
	host, ok := actuation.CollectorHost(p)
	if ok && named == host {
		return true
	}
	if h.audit != nil {
		h.audit.Record(r, "agent_thread.host_rejected", p.Name, "denied", "a collector reports only for its own host")
	}
	wallrefusal.Mark(r.Context(), "lineage.collector-host")
	writeJSON(w, http.StatusForbidden, map[string]string{"error": "a collector token reports only for its own host"})
	return false
}

// unavailable answers a failure of the shared state 503. A collector gets
// a fixed answer: the error of a store every host writes may carry another
// host's stored values (a decode error names them), so it is logged only.
func (h *Handler) unavailable(w http.ResponseWriter, r *http.Request, err error) {
	if actuation.IsCollector(actuation.PrincipalFromContext(r.Context())) {
		slog.Warn("agent_threads", "collector", true, "err", err)
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": "the thread state is unavailable"})
		return
	}
	writeJSON(w, http.StatusServiceUnavailable, map[string]string{"error": err.Error()})
}

// collectorList is what a collector reads of GET /api/v1/agent/threads
// (R5:5.5-12 §1.3): its own host's threads, without titles, and its own
// host's row; no other host and no count of refusals across hosts.
type collectorList struct {
	GeneratedAt          time.Time  `json:"generated_at"`
	SilentAfterSeconds   int64      `json:"silent_after_seconds"`
	ToolGraceSeconds     int64      `json:"tool_grace_seconds"`
	HostLostAfterSeconds int64      `json:"host_lost_after_seconds"`
	Threads              []View     `json:"threads"`
	Hosts                []HostView `json:"hosts"`
}

// ownHost is the part of st a collector bound to host reads: that host's
// threads, each without a title (the title store is global and keyed by
// session alone, C10), and that host's row. Statuses are reckoned from
// this part alone, so no other host's rows bear on the answer.
func (c Config) ownHost(st State, host string) (Config, State) {
	own := State{Threads: map[string]Thread{}, Hosts: map[string]Host{}}
	for k, t := range st.Threads {
		if t.Host == host {
			t.Title = ""
			own.Threads[k] = t
		}
	}
	for k, hb := range st.Hosts {
		if hb.Host == host {
			own.Hosts[k] = hb
		}
	}
	expected := c.ExpectedHosts
	c.ExpectedHosts = nil
	if slices.Contains(expected, host) {
		c.ExpectedHosts = []string{host}
	}
	return c, own
}

// HandleList is GET /api/v1/agent/threads: every retained thread with its
// status, newest first. A collector reads its own host only (ownHost).
// wall: lineage.thread-list-read law: LAW-5 四 reviewed: 2026-12-02 guards: the thread list read without a viewer token revoke: when the list is public data basis: wall_blocks
func (h *Handler) HandleList(w http.ResponseWriter, r *http.Request) {
	st, err := h.rec.State()
	if err != nil {
		h.unavailable(w, r, err)
		return
	}
	f, err := readFilters(r)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if p := actuation.PrincipalFromContext(r.Context()); actuation.IsCollector(p) {
		host, ok := actuation.CollectorHost(p)
		if !ok {
			wallrefusal.Mark(r.Context(), "lineage.thread-list-read")
			writeJSON(w, http.StatusForbidden, map[string]string{"error": "a collector token is bound to a host"})
			return
		}
		cfg, own := h.cfg.ownHost(st, host)
		now := h.now().UTC()
		writeJSON(w, http.StatusOK, collectorList{
			GeneratedAt:          now,
			SilentAfterSeconds:   secs(cfg.SilentAfter),
			ToolGraceSeconds:     secs(cfg.ToolGrace),
			HostLostAfterSeconds: secs(cfg.HostLostAfter),
			Threads:              h.project(r, cfg, own, f, now),
			Hosts:                cfg.HostViews(own, now),
		})
		return
	}
	if h.titles != nil {
		if titles, err := h.titles(r.Context()); err != nil {
			slog.Warn("agent_threads_list", "titles", err)
		} else {
			for k, t := range st.Threads {
				if title, found := titles[t.Thread]; found {
					t.Title = title
					st.Threads[k] = t
				}
			}
		}
	}
	now := h.now().UTC()
	writeJSON(w, http.StatusOK, listResponse{
		GeneratedAt:          now,
		SilentAfterSeconds:   secs(h.cfg.SilentAfter),
		ToolGraceSeconds:     secs(h.cfg.ToolGrace),
		HostLostAfterSeconds: secs(h.cfg.HostLostAfter),
		Threads:              h.project(r, h.cfg, st, f, now),
		Hosts:                h.cfg.HostViews(st, now),
		ThreadsRefused:       st.ThreadsRefused,
		LastThreadRefusal:    st.LastThreadRefusal,
	})
}

// hookSetStaleAfter: a host and vendor whose hooks were not reported for this long reads as stale.
const hookSetStaleAfter = 30 * 24 * time.Hour

type hookSetView struct {
	Host       string    `json:"host"`
	Vendor     string    `json:"vendor"`
	Hooks      []string  `json:"hooks"`
	Skills     []string  `json:"skills"`
	ReportedAt time.Time `json:"reported_at"`
	Stale      bool      `json:"stale"`
}

// HandleHooks is GET /api/v1/agent/hosts/hooks (viewer): the hooks and skills each host and vendor last reported with
// a session_start beat (skills null when that client does not report them), names only (no paths, commands or settings). Whether a hook is trusted or live is not
// the platform's to judge; a client may append it to a name (codex-stop:untrusted).
func (h *Handler) HandleHooks(w http.ResponseWriter, r *http.Request) {
	st, err := h.rec.State()
	if err != nil {
		h.unavailable(w, r, err)
		return
	}
	now := h.now().UTC()
	out := make([]hookSetView, 0, len(st.HookSets))
	for _, s := range st.HookSets {
		out = append(out, hookSetView{Host: s.Host, Vendor: s.Vendor, Hooks: s.Hooks, Skills: s.Skills, ReportedAt: s.ReportedAt, Stale: now.Sub(s.ReportedAt) > hookSetStaleAfter})
	}
	sort.Slice(out, func(i, j int) bool {
		if out[i].Host != out[j].Host {
			return out[i].Host < out[j].Host
		}
		return out[i].Vendor < out[j].Vendor
	})
	writeJSON(w, http.StatusOK, map[string]any{"generated_at": now, "hosts": out, "dropped": st.HooksDropped, "skills_dropped": st.SkillsDropped})
}
