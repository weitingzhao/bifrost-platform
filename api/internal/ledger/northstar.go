package ledger

import (
	_ "embed"
	"encoding/json"
	"net/http"
	"strconv"
	"time"
)

// The north star and its capability ladder (ISSUE-126): one statement of the
// end goal and the rungs toward it, in order. The text and the items each
// rung links are the file; every state on the page is computed. Drawn from
// bifrost-trade-infra agent-config/work/crew/VISION-institution-and-roi-2026-10-24.md §1, §6.
//
//go:embed northstar.json
var northStarFile []byte

// NorthStar is the end goal and its ladder as the file holds them.
type NorthStar struct {
	Statement string `json:"statement"`
	Ideal     string `json:"ideal"`
	Rungs     []Rung `json:"rungs"`
}

// Rung is one capability level: what accumulates, the breakthrough that
// proves it, and the ledger items (line/In ids) that build toward it.
type Rung struct {
	ID           string   `json:"id"`
	Title        string   `json:"title"`
	Accumulates  string   `json:"accumulates"`
	Breakthrough string   `json:"breakthrough"`
	Items        []string `json:"items"`
}

// RungView is a rung with its computed state. A rung is reached only when
// the audit concludes 达到 on its id (north-star/<id>); its items' rollup
// shows the work toward it but never reaches it on its own.
type RungView struct {
	Rung
	State  State      `json:"state"`
	Rollup Rollup     `json:"rollup"`
	Linked []ItemView `json:"linked"`
}

// NorthStarView is the page: the goal, the rungs, and Next, the first rung
// not reached (the next breakthrough), empty when all are.
type NorthStarView struct {
	Statement  string     `json:"statement"`
	Ideal      string     `json:"ideal"`
	Rungs      []RungView `json:"rungs"`
	Next       string     `json:"next"`
	ComputedAt time.Time  `json:"computed_at"`
}

func loadNorthStar() (NorthStar, error) {
	var ns NorthStar
	err := json.Unmarshal(northStarFile, &ns)
	return ns, err
}

// northStar computes the page from the ledger's latest versions and commits.
func (rt Routes) northStar(r *http.Request, ns NorthStar, latest map[string]Version, commits []Commit) NorthStarView {
	ctx := r.Context()
	out := NorthStarView{Statement: ns.Statement, Ideal: ns.Ideal, Rungs: []RungView{}, ComputedAt: time.Now().UTC()}
	for _, rung := range ns.Rungs {
		rv := RungView{Rung: rung, Rollup: *newRollup(), Linked: []ItemView{}}
		if rv.Items == nil {
			rv.Items = []string{}
		}
		for _, id := range rung.Items {
			// An item moved to another line is read where it went (5-approvals/I43).
			if to, ok := resolveMoved(id, latest); ok {
				id = to
			}
			v, ok := latest[id]
			if !ok {
				continue
			}
			iv := ItemView{ID: v.ID, Kind: v.Kind, Title: v.Title, Line: v.Line, Work: nonNil(v.Work), Commits: nonNil(v.Commits), Standards: nonNil(v.Standards), Refs: nonNil(v.Refs), Version: v.Version}
			iv.State = rt.state(ctx, v.Entry, commits)
			if v.Kind == KindItem && v.Dropped == "" && !v.away() {
				rv.Rollup.add(iv)
			}
			rv.Linked = append(rv.Linked, iv)
		}
		rv.Rollup.finish()
		rv.State = rt.rungState(r, rung.ID, rv.Rollup, len(rv.Linked))
		if out.Next == "" && rv.State.Status != StateOK {
			out.Next = rung.ID
		}
		out.Rungs = append(out.Rungs, rv)
	}
	return out
}

func (rt Routes) rungState(r *http.Request, id string, roll Rollup, linked int) State {
	st := State{Evidence: []EvidenceRef{}}
	if rt.Evidence.Audit != nil {
		if v, ok, _ := rt.Evidence.Audit(r.Context(), "north-star/"+id); ok {
			st.Evidence = append(st.Evidence, EvidenceRef{Kind: "audit", Ref: v.Ref, At: v.At, Note: v.Verdict})
			switch v.Verdict {
			case auditReached:
				st.Status, st.Reason = StateOK, "the audit concluded 达到"
				return st
			case auditPartly:
				st.Status, st.Reason = StateWarn, "the audit concluded 部分"
				return st
			case auditMissed:
				st.Status, st.Reason = StateFail, "the audit concluded 没达到"
				return st
			}
		}
	}
	if linked == 0 {
		st.Status, st.Reason = StateUnknown, "unmeasured: no audit conclusion and no ledger item linked"
		return st
	}
	st.Status = StatePending
	st.Reason = "not yet audited; linked items: " + strconv.Itoa(roll.ItemsDone) + " done, " + strconv.Itoa(roll.ItemsOpen) + " open, " + strconv.Itoa(roll.ItemsUnknown) + " unmeasured"
	return st
}

// HandleNorthStar is GET /ledger/north-star.
func (rt Routes) HandleNorthStar(w http.ResponseWriter, r *http.Request) {
	r = rt.withReadingWait(r)
	ns, err := loadNorthStar()
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	latest, _, commits, err := rt.load(r.Context())
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, rt.northStar(r, ns, latest, commits))
}
