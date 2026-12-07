package coordapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// HandleTeamIdle is the side sessions an opener started, each with its last
// beat, its open tasks and whether it is idle, and the opener's open ledger
// items (GET /team-idle?for=; coord.ReadTeams): for names a thread or a roster
// address, the caller when left out; all=1 lists every opener's team. An idle
// team whose opener's lines have open items reads alert, the case the team
// watch writes seat.team.idle for. The stalled tasks an opener sent are GET
// /tasks?state=stalled. unheard is the threads whose letters wait unheard
// (coord.ReadUnheard): the caller's own and its sides', every one with all=1.
func (rt Routes) HandleTeamIdle(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	actor := q.Get("for")
	ro := rt.roster()
	all := q.Get("all") == "1"
	switch {
	case all:
	case actor == "":
		who, err := rt.Host.Writer(r)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "for names a thread or a roster address")
			return
		}
		actor = who.Actor
	case strings.HasPrefix(actor, coord.RosterPrefix):
		var err error
		if actor, err = ro.ResolveAddress(actor); err != nil {
			rt.Host.Fail(w, err)
			return
		}
	}
	now := time.Now()
	teams, read, err := coord.ReadTeams(r.Context(), rt.Host.DB(), rt.Sides, rt.Activity, rt.Commits, rt.LinesOpen, ro.Successors, ro.LineMates, now)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	out := []coord.Team{}
	for _, t := range teams {
		if all || ro.Successors.Same(t.Opener, actor) {
			out = append(out, t)
		}
	}
	unheard, mailRead, err := coord.ReadUnheard(r.Context(), rt.Host.DB(), rt.Sides, rt.Activity, ro.Successors, now)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	heard := []coord.Unheard{}
	for _, u := range unheard {
		if all || ro.Successors.Same(u.Thread, actor) || (u.Opener != "" && ro.Successors.Same(u.Opener, actor)) {
			heard = append(heard, u)
		}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"for": actor, "teams": out, "sides_read": read, "unheard": heard, "mail_read": mailRead,
		"unheard_after_minutes": int(coord.MailUnheardAfter / time.Minute), "read_at": now.UTC().Format(time.RFC3339),
		"idle_after_minutes": int(coord.TaskStallAfter / time.Minute), "sides_within_hours": int(coord.TeamSidesWithin / time.Hour),
		"note": "a team is the side sessions a thread opened (their heartbeats name it), heard within sides_within_hours; a side is idle when it has not beat for idle_after_minutes, has no open task and is not waiting on a CI run or landing of its commits (from lineage) or holding the release window (reason waiting_ci, waiting_window); a team is idle when every side is, idle_since its newest beat; lines are the opener's seats' open ledger items, read only for idle teams; alert is an idle team with open items, which the workers say once per idle spell and at most hourly as seat.team.idle to the opener; unheard is the threads (the caller's own, or its sides') whose oldest unread letter has waited unheard_after_minutes with no sign of life within unheard_after_minutes (busy: a sign that recent, the letters unread all the same, a session in a long foreground wait; listed, not said), which the workers say once per oldest letter and at most hourly as seat.mail.unheard to the opener, or to the coordinator when no one opened the thread"})
}
