package coordapi

import (
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// HandleTeam is what a seat's direct reports last reported (GET
// /team?seat=<seat id or name>): each report's newest status and hand-over
// of the last week, summaries only (coord.ReadTeam).
func (rt Routes) HandleTeam(w http.ResponseWriter, r *http.Request) {
	ro := coord.Roster{}
	if rt.Roster != nil {
		ro = rt.Roster()
	}
	id, reports, err := ro.Team(r.URL.Query().Get("seat"))
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	now := time.Now()
	if err := coord.ReadTeam(r.Context(), rt.Host.DB(), reports, now); err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"seat": id, "reports": reports, "since": now.Add(-coord.TeamWindow).UTC().Format(time.RFC3339),
		"note": "summaries only, masked for secrets; the texts are the receivers'"})
}
