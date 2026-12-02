package ledger

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Host is what the routes stand on (the agent runtime's routes lend it).
type Host interface {
	DB() eventlog.DB
	Writer(*http.Request) (actor.Writer, error)
	Decode(w http.ResponseWriter, r *http.Request, v any) bool
	JSON(w http.ResponseWriter, status int, v any)
	Fail(w http.ResponseWriter, err error)
}

// Routes serve the ledgers: GET /ledger/lines, GET /ledger/lines/{line},
// GET /ledger/entry?id=, PUT /ledger/entry.
type Routes struct {
	Host     Host
	Seats    Seats
	Evidence Evidence
}

// LineView is one line on the all-lines page.
type LineView struct {
	ID             string         `json:"id"`
	Goal           string         `json:"goal"`
	Counts         map[string]int `json:"counts"`
	Unmeasured     int            `json:"unmeasured"`
	Items          int            `json:"items"`
	LastEvidenceAt *time.Time     `json:"last_evidence_at"`
	LastWriteAt    time.Time      `json:"last_write_at"`
}

// StandardView is a standard of a line, with its version.
type StandardView struct {
	ID        string    `json:"id"`
	Version   int       `json:"version"`
	Title     string    `json:"title"`
	Text      string    `json:"text"`
	Measure   string    `json:"measure"`
	Parent    string    `json:"parent,omitempty"`
	ChangedAt time.Time `json:"changed_at"`
}

// ItemView is an item of a line with its computed state.
type ItemView struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	Title     string    `json:"title"`
	Text      string    `json:"text,omitempty"`
	Parent    string    `json:"parent,omitempty"`
	Standards []string  `json:"standards"`
	Work      []string  `json:"work"`
	WaitingOn string    `json:"waiting_on,omitempty"`
	Refs      []string  `json:"refs"`
	Version   int       `json:"version"`
	Since     time.Time `json:"since"`
	State
}

// RefView flags an item citing a standard that changed after the item was
// last written.
type RefView struct {
	Item        string `json:"item"`
	Standard    string `json:"standard"`
	VersionSeen int    `json:"version_seen"`
	VersionNow  int    `json:"version_now"`
}

// LineDetail is one line's page.
type LineDetail struct {
	ID         string         `json:"id"`
	Goals      []ItemView     `json:"goals"`
	Goal       string         `json:"goal"`
	Standards  []StandardView `json:"standards"`
	Items      []ItemView     `json:"items"`
	Refs       []RefView      `json:"refs"`
	ComputedAt time.Time      `json:"computed_at"`
}

func (rt Routes) load(ctx context.Context) (map[string]Version, map[string][]Version, []Commit, error) {
	var latest map[string]Version
	var all map[string][]Version
	err := eventlog.InTx(ctx, rt.Host.DB(), func(tx pgx.Tx) error {
		var err error
		latest, all, err = readAll(ctx, tx)
		return err
	})
	if err != nil {
		return nil, nil, nil, err
	}
	var commits []Commit
	if rt.Evidence.Commits != nil {
		commits, _ = rt.Evidence.Commits(ctx) // no commits read: items read unknown, with the reason
	}
	return latest, all, commits, nil
}

func (rt Routes) state(ctx context.Context, e Entry, commits []Commit) State {
	var v Verdict
	audited := false
	if rt.Evidence.Audit != nil {
		v, audited, _ = rt.Evidence.Audit(ctx, e.ID)
	}
	return stateOf(e, commits, v, audited)
}

func (rt Routes) detail(ctx context.Context, line string, latest map[string]Version, all map[string][]Version, commits []Commit) LineDetail {
	d := LineDetail{ID: line, Goals: []ItemView{}, Standards: []StandardView{}, Items: []ItemView{}, Refs: []RefView{}, ComputedAt: time.Now().UTC()}
	ids := make([]string, 0)
	for id, v := range latest {
		if v.Line == line {
			ids = append(ids, id)
		}
	}
	sort.Slice(ids, func(i, j int) bool { return idLess(ids[i], ids[j]) })
	for _, id := range ids {
		v := latest[id]
		switch v.Kind {
		case KindStandard:
			d.Standards = append(d.Standards, StandardView{ID: v.ID, Version: v.Version, Title: v.Title, Text: v.Text, Measure: v.Measure, Parent: v.Parent, ChangedAt: v.At})
		default:
			iv := ItemView{ID: v.ID, Kind: v.Kind, Title: v.Title, Text: v.Text, Parent: v.Parent, Standards: nonNil(v.Standards), Work: nonNil(v.Work),
				WaitingOn: v.WaitingOn, Refs: nonNil(v.Refs), Version: v.Version, Since: firstAt(all[id])}
			if v.Kind == KindGoal {
				iv.State = State{Status: StateInfo, Reason: "a goal", Evidence: []EvidenceRef{}}
				d.Goals = append(d.Goals, iv)
				if d.Goal == "" {
					d.Goal = v.Title
				}
				continue
			}
			iv.State = rt.state(ctx, v.Entry, commits)
			d.Items = append(d.Items, iv)
			for _, s := range v.Standards {
				seen, now := versionAt(all[s], v.At), latest[s].Version
				if now > 0 && seen < now {
					d.Refs = append(d.Refs, RefView{Item: v.ID, Standard: s, VersionSeen: seen, VersionNow: now})
				}
			}
		}
	}
	return d
}

// HandleLines is GET /ledger/lines.
func (rt Routes) HandleLines(w http.ResponseWriter, r *http.Request) {
	latest, all, commits, err := rt.load(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out := []LineView{}
	for _, line := range lines(latest) {
		d := rt.detail(r.Context(), line, latest, all, commits)
		lv := LineView{ID: line, Goal: d.Goal, Counts: map[string]int{StateOK: 0, StateWarn: 0, StateFail: 0, StatePending: 0, StateUnknown: 0, StateInfo: 0, StateBoundary: 0}}
		for _, it := range d.Items {
			lv.Counts[it.Status]++
			lv.Items++
			if it.Status == StateUnknown {
				lv.Unmeasured++
			}
			for _, ev := range it.Evidence {
				if lv.LastEvidenceAt == nil || ev.At.After(*lv.LastEvidenceAt) {
					at := ev.At
					lv.LastEvidenceAt = &at
				}
			}
		}
		for _, v := range latest {
			if v.Line == line && v.At.After(lv.LastWriteAt) {
				lv.LastWriteAt = v.At
			}
		}
		out = append(out, lv)
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"lines": out, "computed_at": time.Now().UTC(), "window": rt.Evidence.Window})
}

// HandleLine is GET /ledger/lines/{line}.
func (rt Routes) HandleLine(w http.ResponseWriter, r *http.Request) {
	line := chi.URLParam(r, "line")
	latest, all, commits, err := rt.load(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	d := rt.detail(r.Context(), line, latest, all, commits)
	if len(d.Goals)+len(d.Standards)+len(d.Items) == 0 {
		rt.Host.JSON(w, http.StatusNotFound, map[string]string{"error": "not_found", "message": "no entries for line " + line})
		return
	}
	rt.Host.JSON(w, http.StatusOK, d)
}

// HandleEntry is GET /ledger/entry?id=: an entry's versions, newest last.
func (rt Routes) HandleEntry(w http.ResponseWriter, r *http.Request) {
	id := strings.TrimSpace(r.URL.Query().Get("id"))
	vs, err := History(r.Context(), rt.Host.DB(), id)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if len(vs) == 0 {
		rt.Host.JSON(w, http.StatusNotFound, map[string]string{"error": "not_found", "message": "no entry " + id})
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"id": id, "versions": vs})
}

// HandlePut is PUT /ledger/entry: the writer's line's entry, as its next
// version. A line writes only its own entries; nothing here writes a state.
func (rt Routes) HandlePut(w http.ResponseWriter, r *http.Request) {
	var e Entry
	if !rt.Host.Decode(w, r, &e) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	v, err := Write(r.Context(), rt.Host.DB(), rt.Seats, who, e)
	if errors.Is(err, ErrNotYours) {
		rt.Host.JSON(w, http.StatusForbidden, map[string]string{"error": "forbidden", "message": err.Error()})
		return
	}
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, v)
}

func nonNil(s []string) []string {
	if s == nil {
		return []string{}
	}
	return s
}

func firstAt(vs []Version) time.Time {
	if len(vs) == 0 {
		return time.Time{}
	}
	return vs[0].At
}

// versionAt is the version of a standard that was newest at t (0: none yet).
func versionAt(vs []Version, t time.Time) int {
	seen := 0
	for _, v := range vs {
		if !v.At.After(t) {
			seen = v.Version
		}
	}
	return seen
}

// idLess orders ids by kind letter, then number.
func idLess(a, b string) bool {
	ka, na := split(a)
	kb, nb := split(b)
	if ka != kb {
		return ka < kb
	}
	return na < nb
}

func split(id string) (string, int) {
	i := strings.LastIndex(id, "/")
	if i < 0 || i+1 >= len(id) {
		return id, 0
	}
	n := 0
	for _, c := range id[i+2:] {
		n = n*10 + int(c-'0')
	}
	return id[i+1 : i+2], n
}
