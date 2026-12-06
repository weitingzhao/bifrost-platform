package lawapi

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
)

func issueAt(id string, times int, first, last string) lawstore.OwnerIssueRead {
	f, _ := time.Parse(time.RFC3339, first)
	l, _ := time.Parse(time.RFC3339, last)
	return lawstore.OwnerIssueRead{OwnerIssue: lawstore.OwnerIssue{Issue: id, Times: times, FirstAt: f, LastAt: l,
		Quotes: []string{"long words"}, Evidence: []string{"m1"}, Detail: "d"}, Stage: "open"}
}

// 11-station S0 baseline 12-05: three fresh sessions asked for their domain's
// newest issue each hit the output limit and sorted by hand; sort and limit
// answer it in the read.
func TestSortLimitIssues(t *testing.T) {
	list := func() []lawstore.OwnerIssueRead {
		return []lawstore.OwnerIssueRead{
			issueAt("ISSUE-1", 9, "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z"),
			issueAt("ISSUE-2", 1, "2026-11-20T00:00:00Z", "2026-11-21T00:00:00Z"),
			issueAt("ISSUE-3", 4, "2026-11-10T00:00:00Z", "2026-12-01T00:00:00Z"),
		}
	}
	ids := func(l []lawstore.OwnerIssueRead) (s []string) {
		for _, m := range l {
			s = append(s, m.Issue)
		}
		return
	}
	for _, c := range []struct {
		by    string
		limit int
		want  string
	}{
		{"last_at", 1, "[ISSUE-3]"},
		{"first_at", 2, "[ISSUE-2 ISSUE-3]"},
		{"times", 0, "[ISSUE-1 ISSUE-3 ISSUE-2]"},
		{"", 0, "[ISSUE-1 ISSUE-2 ISSUE-3]"}, // control: no sort keeps the store's order
	} {
		if s := "[" + strings.Join(ids(sortLimitIssues(list(), c.by, c.limit)), " ") + "]"; s != c.want {
			t.Errorf("sort %q limit %d: got %s, want %s", c.by, c.limit, s, c.want)
		}
	}
}

// The brief form leaves out his words and the evidence ids, which make the
// whole list large; they are read per issue.
func TestBriefOfLeavesOutWords(t *testing.T) {
	b, _ := json.Marshal(briefOf(issueAt("ISSUE-1", 2, "2026-11-01T00:00:00Z", "2026-11-02T00:00:00Z")))
	var m map[string]any
	_ = json.Unmarshal(b, &m)
	for _, k := range []string{"quotes", "evidence", "detail"} {
		if _, ok := m[k]; ok {
			t.Errorf("brief carries %s", k)
		}
	}
	for _, k := range []string{"issue", "title", "stage", "action", "times", "first_at", "last_at"} {
		if _, ok := m[k]; !ok {
			t.Errorf("brief lacks %s", k)
		}
	}
}
