package catalog

import (
	"encoding/json"
	"strings"
	"testing"
)

// 2026-12-05, ISSUE-51 (charter 0-2-catalog section 7): the roster mixed
// departments with no English title and tasks with no works_for or end, so
// a page could not tell a department from a task nor a one-off from a
// standing seat. The seat check lists each break in naming. Controls: a
// department with an English title, a task with works_for and job, and an
// ended row raise nothing; naming does not touch problems.
func TestSeatCheckListsNamingBreaks(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "seat", Sources: []string{"infra:c/seats.yaml"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	tree := Tree{Commit: "c", Files: []string{"c/seats.yaml", "c/a.md", "c/b.md"},
		Read: func(p string) ([]byte, bool, error) {
			return []byte(`seats:
  - {id: a, charter: a.md, domain_id: plan, kind: owner, title: "1 Foundation / 地图"}
  - {id: b, charter: b.md, domain_id: plan, kind: owner, title: 主统筹}
temporary:
  - {id: ok-task, kind: temporary, invited_by: a, works_for: a, job: one thing}
  - {id: loose, kind: temporary, invited_by: a}
  - {id: old, kind: temporary, invited_by: a, ended: "2026-12-01"}
`), true, nil
		}}
	s.keepSeats("infra", tree)
	c := s.seatCheck([]contractDomain{{ID: "plan"}})
	got := strings.Join(c.Naming, "|")
	want := "naming: b: a department with no English title|naming: loose: a task with neither ended nor job|naming: loose: a task with no works_for"
	if got != want {
		t.Errorf("naming %q, want %q", got, want)
	}
	if len(c.Problems) != 0 {
		t.Errorf("problems %v", c.Problems)
	}
}
