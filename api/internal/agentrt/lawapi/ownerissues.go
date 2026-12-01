package lawapi

import (
	"net/http"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

type ownerIssuesBody struct {
	Issues []lawstore.OwnerIssue `json:"issues"`
}

// HandlePostOwnerIssues is POST /owner-issues {issues}: the legislation line
// records the issues it drew from what the Owner said: his complaints, pains
// and needs go here (ISSUE-104); an issue that did not change records
// nothing, so the whole list may be posted again. Answers {recorded}.
func (rt Routes) HandlePostOwnerIssues(w http.ResponseWriter, r *http.Request) {
	var b ownerIssuesBody
	if !rt.Host.Decode(w, r, &b) {
		return
	}
	who, err := rt.Host.Writer(r)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	n, err := lawstore.RecordOwnerIssues(r.Context(), rt.Host.DB(), who, b.Issues)
	if err != nil {
		rt.Host.Fail(w, err)
		return
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"recorded": n})
}

// HandleGetOwnerIssues is GET /owner-issues[?to=<line or domain>][&archived=1]:
// every issue as it stands with its stage (open, watching, solved, dropped),
// leaving out the archived ones unless archived=1 (archived counts them either
// way), the most often said first, with how many go each way and
// how many a law answers whose pain came back, and by_law: for each law, its
// issues and whether they eased after it; with to, only the issues routed
// to that line or domain: every agent reads the complaints in its own
// business (ISSUE-104). Read-only.
func (rt Routes) HandleGetOwnerIssues(w http.ResponseWriter, r *http.Request) {
	issues, err := lawstore.OwnerIssues(r.Context(), rt.Host.DB())
	if err != nil {
		rt.Host.Logf("owner-issues: %v", err)
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the Owner's issues are unavailable")
		return
	}
	to, withArchived := r.URL.Query().Get("to"), r.URL.Query().Get("archived") == "1"
	// by_law judges a law by all of its issues, archived ones too.
	var all, kept []lawstore.OwnerIssueRead
	archived := 0
	for _, m := range issues {
		if to != "" && m.To != to {
			continue
		}
		all = append(all, m)
		if m.Archived {
			archived++
			if !withArchived {
				continue
			}
		}
		kept = append(kept, m)
	}
	issues = kept
	if issues == nil {
		issues = []lawstore.OwnerIssueRead{}
	}
	byAction, byStatus, byStage, cameBack := map[string]int{}, map[string]int{}, map[string]int{}, 0
	for _, m := range issues {
		byAction[m.Action]++
		byStatus[m.Status]++
		byStage[m.Stage]++
		if m.SaidAfterLaw != nil && *m.SaidAfterLaw > 0 {
			cameBack++
		}
	}
	rt.Host.JSON(w, http.StatusOK, map[string]any{"issues": issues, "total": len(issues),
		"by_action": byAction, "by_status": byStatus, "by_stage": byStage, "archived": archived, "came_back_after_law": cameBack,
		"by_law": lawstore.LawEffects(all, time.Now())})
}
