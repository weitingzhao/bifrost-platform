package lawapi

import (
	"net/http"
	"sort"
	"strconv"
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
//
// A domain's whole list runs past an agent tool's output limit, so a new
// session lands it in a file and guesses field names (11-station S0 baseline,
// 12-05): issue=<ISSUE-n> answers that one issue whole; sort (last_at,
// first_at or times, newest or most first) and limit cut the list; brief=1
// answers each issue with its list fields only (briefIssue) and leaves out
// by_law. The counts are taken before limit, over what to and archived keep.
func (rt Routes) HandleGetOwnerIssues(w http.ResponseWriter, r *http.Request) {
	issues, err := lawstore.OwnerIssues(r.Context(), rt.Host.DB())
	if err != nil {
		rt.Host.Logf("owner-issues: %v", err)
		rt.Host.Error(w, http.StatusServiceUnavailable, "unavailable", "the Owner's issues are unavailable")
		return
	}
	q := r.URL.Query()
	to, withArchived := q.Get("to"), q.Get("archived") == "1"
	if one := q.Get("issue"); one != "" {
		// One issue whole, archived or not: the read before a record_owner_issues.
		for _, m := range issues {
			if m.Issue == one {
				rt.Host.JSON(w, http.StatusOK, map[string]any{"issues": []lawstore.OwnerIssueRead{m}, "total": 1})
				return
			}
		}
		rt.Host.Error(w, http.StatusNotFound, "not_found", "no issue "+one)
		return
	}
	sortBy, brief := q.Get("sort"), q.Get("brief") == "1"
	if sortBy != "" && sortBy != "last_at" && sortBy != "first_at" && sortBy != "times" {
		rt.Host.Error(w, http.StatusBadRequest, "bad_sort", "sort is last_at, first_at or times")
		return
	}
	limit := 0
	if v := q.Get("limit"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n < 1 {
			rt.Host.Error(w, http.StatusBadRequest, "bad_limit", "limit is a whole number above 0")
			return
		}
		limit = n
	}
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
	total := len(issues)
	issues = sortLimitIssues(issues, sortBy, limit)
	out := map[string]any{"total": total, "returned": len(issues),
		"by_action": byAction, "by_status": byStatus, "by_stage": byStage, "archived": archived, "came_back_after_law": cameBack}
	if brief {
		list := make([]briefIssue, len(issues))
		for i, m := range issues {
			list[i] = briefOf(m)
		}
		out["issues"] = list
	} else {
		out["issues"] = issues
		out["by_law"] = lawstore.LawEffects(all, time.Now())
	}
	rt.Host.JSON(w, http.StatusOK, out)
}

// briefIssue is an issue's list fields: enough to pick one, then read it whole
// with issue=<ISSUE-n> (his words, evidence ids, detail).
type briefIssue struct {
	Issue   string    `json:"issue"`
	Title   string    `json:"title"`
	Stage   string    `json:"stage"`
	Action  string    `json:"action"`
	Status  string    `json:"status"`
	To      string    `json:"to,omitempty"`
	Times   int       `json:"times"`
	FirstAt time.Time `json:"first_at"`
	LastAt  time.Time `json:"last_at"`
	Laws    []string  `json:"laws,omitempty"`
}

func briefOf(m lawstore.OwnerIssueRead) briefIssue {
	return briefIssue{Issue: m.Issue, Title: m.Title, Stage: m.Stage, Action: m.Action, Status: m.Status, To: m.To,
		Times: m.Times, FirstAt: m.FirstAt, LastAt: m.LastAt, Laws: m.Laws}
}

// sortLimitIssues orders by sort (newest or most first; "" keeps the store's
// order, most often said first) and keeps the first limit (0: all).
func sortLimitIssues(issues []lawstore.OwnerIssueRead, by string, limit int) []lawstore.OwnerIssueRead {
	switch by {
	case "last_at":
		sort.SliceStable(issues, func(i, j int) bool { return issues[i].LastAt.After(issues[j].LastAt) })
	case "first_at":
		sort.SliceStable(issues, func(i, j int) bool { return issues[i].FirstAt.After(issues[j].FirstAt) })
	case "times":
		sort.SliceStable(issues, func(i, j int) bool { return issues[i].Times > issues[j].Times })
	}
	if limit > 0 && len(issues) > limit {
		issues = issues[:limit]
	}
	return issues
}
