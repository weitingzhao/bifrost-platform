package coordapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// HandleTasks is the task letters to or from an actor, each with its state
// (GET /tasks?for=&state=open|all; coord.ReadTasks): for names an actor or
// a roster address, and is the caller when left out. The work desk reads its
// queue here and Ops reads every line's; a task's text is masked as a
// letter's is. state=open (the default) keeps the queued and claimed.
func (rt Routes) HandleTasks(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	actor := q.Get("for")
	switch {
	case actor == "":
		who, err := rt.Host.Writer(r)
		if err != nil {
			rt.Host.Error(w, http.StatusBadRequest, "bad_request", "for names an actor (thread:…, seat:…, owner) or a roster address")
			return
		}
		actor = who.Actor
	case strings.HasPrefix(actor, coord.RosterPrefix):
		ro := coord.Roster{}
		if rt.Roster != nil {
			ro = rt.Roster()
		}
		var err error
		if actor, err = ro.ResolveAddress(actor); err != nil {
			rt.Host.Fail(w, err)
			return
		}
	}
	state := q.Get("state")
	if state != "" && state != "open" && state != "all" {
		rt.Host.Error(w, http.StatusBadRequest, "bad_request", "state is open or all")
		return
	}
	now := time.Now()
	tasks, err := coord.ReadTasks(r.Context(), rt.Host.DB(), actor, state != "all", now)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	if tasks == nil {
		tasks = []coord.Task{}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"for": actor, "tasks": tasks, "read_at": now.UTC().Format(time.RFC3339),
		"note": "a task's state is read from the letters about it: queued (not read), claimed (read), delivered (a letter of its receiver names it in task_id), accepted or returned (its sender's verdict), cancelled (its sender's verdict before it was read), withdrawn (its sender's verdict before a delivery, closing a task read but not to be delivered), expired (past need_by, not read). position is the place in the receiver's queue: priority, then age. Texts are masked for secrets"})
}
