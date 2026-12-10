package coordapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// HandleTasks is the task letters to or from an actor, each with its state
// (GET /tasks?for=&state=open|stalled|all&task_ids=; coord.ReadTasks): for names an actor or
// a roster address, and is the caller when left out. The work desk reads its
// queue here and Ops reads every line's; a task's text is masked as a
// letter's is. state=open (the default) keeps the queued and claimed;
// state=stalled the open tasks for sent whose taker has been quiet
// coord.TaskStallAfter (each open task carries its stall).
func (rt Routes) HandleTasks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	actor := q.Get("for")
	ro := rt.roster()
	switch {
	case actor == "":
		who, err := rt.Host.Writer(r)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "for names an actor (thread:…, seat:…, owner) or a roster address")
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
	state := q.Get("state")
	if state != "" && state != "open" && state != "all" && state != "stalled" {
		rt.Host.Error(w, http.StatusBadRequest, "bad_request", "state is open, stalled or all")
		return
	}
	now := time.Now()
	actor = ro.Successors.Of(actor)
	tasks, err := coord.ReadTasks(r.Context(), rt.Host.DB(), actor, state != "all", now, ro.Successors, ro.LineMates)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	// Each open task's stall, from its taker's signs (coord.StallOf); with
	// none read, tasks carry no stall and state=stalled lists none.
	signs := false
	if rt.Activity != nil {
		if last, read := rt.Activity(r.Context(), coord.Takers(tasks, ro.Successors)); read {
			coord.WithStalls(tasks, last, now, ro.Successors)
			signs = true
		}
	}
	if state == "stalled" {
		// The tasks this actor sent whose taker is quiet: the sender's list.
		out := tasks[:0]
		for _, t := range tasks {
			if t.Stall != nil && t.Stall.Stalled && ro.Successors.Same(t.From, actor) {
				out = append(out, t)
			}
		}
		tasks = out
	}
	if ids := q.Get("task_ids"); ids != "" {
		// Only these tasks (a seat.task.stalled's ref names its own).
		want := map[string]bool{}
		for _, id := range strings.Split(ids, ",") {
			want[strings.TrimSpace(id)] = true
		}
		out := tasks[:0]
		for _, t := range tasks {
			if want[t.ID] {
				out = append(out, t)
			}
		}
		tasks = out
	}
	if tasks == nil {
		tasks = []coord.Task{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"for": actor, "tasks": tasks, "read_at": now.UTC().Format(time.RFC3339), "signs_read": signs,
		"stall_after_minutes": int(coord.TaskStallAfter / time.Minute),
		"late_after_minutes":  int(coord.MailUnheardAfter / time.Minute),
		"note":                "a task's state is read from the letters about it: queued (not read), claimed (read), delivered (a letter of its receiver names it in task_id), accepted (its sender's verdict, after a delivery or before one) or returned (its verdict on a delivery; both from any thread of the sender's line: a seat it sits or a temporary visit working for it), cancelled (its sender's verdict before it was read), withdrawn (its sender's verdict before a delivery, closing a task read but not to be delivered), expired (past need_by, not read). late says a queued task has gone unread longer than late_after_minutes. An open task's stall says whether its taker (the thread that sits its seat now) is working, a sign of life (a heartbeat, a letter read or sent, a commit) within stall_after_minutes, or stalled, quiet that long; state=stalled keeps the tasks for sent whose taker is stalled. position is the place in the receiver's queue: priority, then age. Texts are masked for secrets"})
}
