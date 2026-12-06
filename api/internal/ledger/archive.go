package ledger

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
)

// Archive (m_01M966KBDBQS6PRDH5QX56KYSC): a line's page keeps what is done
// apart from what is open and to come. A goal reads closed once its rounds
// are all past and nothing under it is open; a line can also put a goal, a
// round or an item away with archived. With ?fold=true the page leaves both
// out, with past rounds, and counts them under archived; without it the page
// is whole, each entry carrying archived and closed. Counts, rollups and percents are computed before anything is left
// out, so archiving changes none of them.

// ArchivedView is what a line's page left out, kind by kind.
type ArchivedView struct {
	Goals     IDCount `json:"goals"`
	Rounds    IDCount `json:"rounds"`
	Items     IDCount `json:"items"`
	Standards IDCount `json:"standards"`
	// How says how to read them.
	How string `json:"how"`
}

// IDCount is a count with its ids.
type IDCount struct {
	Count int      `json:"count"`
	IDs   []string `json:"ids"`
}

func (c *IDCount) add(id string) {
	if !slices.Contains(c.IDs, id) {
		c.IDs = append(c.IDs, id)
		c.Count++
	}
}

func archivedKey(e Entry) string { return e.Archived }

func boolParam(r *http.Request, k string) bool {
	switch strings.ToLower(strings.TrimSpace(r.URL.Query().Get(k))) {
	case "1", "true", "yes":
		return true
	}
	return false
}

// closeGoals marks the goals the system reads done: served by at least one
// written round, every one of them past, and no open item under the goal.
func closeGoals(d *LineDetail, line string, latest map[string]Version) {
	for i, g := range d.Goals {
		var serving []string
		past := true
		for _, r := range d.Rounds {
			if r.Implicit || r.Parent != g.ID && !slices.Contains(r.Goals, g.ID) {
				continue
			}
			serving = append(serving, r.ID)
			past = past && r.State == RoundPast
		}
		if len(serving) == 0 || !past {
			continue
		}
		open := false
		for _, iv := range d.Items {
			open = open || goalOf(iv.ID, line, latest) == g.ID
		}
		if open {
			continue
		}
		d.Goals[i].Closed = true
		d.Goals[i].ClosedReason = fmt.Sprintf("every round serving it is past (%s) and no item under it is open", strings.Join(serving, ", "))
	}
}

// folded is a line's page without what is archived, closed or past: goals
// archived or closed, and the standards, items and rounds under them;
// archived rounds and items; past rounds. What is left out is counted, with
// ids, in Archived.
func folded(d LineDetail, line string, latest map[string]Version) LineDetail {
	a := &ArchivedView{Goals: IDCount{IDs: []string{}}, Rounds: IDCount{IDs: []string{}}, Items: IDCount{IDs: []string{}}, Standards: IDCount{IDs: []string{}},
		How: "read them without fold (get_ledger archived: true), or one goal whole with parent=<goal>"}
	away := map[string]bool{}
	goals := []ItemView{}
	for _, g := range d.Goals {
		if g.Archived != "" || g.Closed {
			away[g.ID] = true
			a.Goals.add(g.ID)
			continue
		}
		goals = append(goals, g)
	}
	d.Goals = goals
	under := func(id string) bool { g := goalOf(id, line, latest); return g != "" && away[g] }
	keep := func(in []ItemView) []ItemView {
		out := []ItemView{}
		for _, iv := range in {
			if iv.Archived != "" || under(iv.ID) {
				a.Items.add(iv.ID)
				continue
			}
			out = append(out, iv)
		}
		return out
	}
	d.Items, d.Decided = keep(d.Items), keep(d.Decided)
	d.Done.Recent, d.Done.every = keep(d.Done.Recent), keep(d.Done.every)
	if d.Done.All != nil {
		d.Done.All = keep(d.Done.All)
	}
	std := []StandardView{}
	for _, s := range d.Standards {
		if under(s.ID) {
			a.Standards.add(s.ID)
			continue
		}
		std = append(std, s)
	}
	d.Standards = std
	rounds := []RoundView{}
	for _, r := range d.Rounds {
		allAway := len(r.Goals) > 0
		for _, g := range r.Goals {
			allAway = allAway && away[g]
		}
		if r.Archived != "" || r.State == RoundPast || r.Parent != "" && away[r.Parent] || allAway {
			a.Rounds.add(r.ID)
			continue
		}
		rounds = append(rounds, r)
	}
	if d.Rounds != nil {
		d.Rounds = rounds
	}
	cands := []CandidateView{}
	for _, c := range d.Candidates {
		if latest[c.ID].Archived != "" || under(c.ID) {
			a.Items.add(c.ID)
			continue
		}
		cands = append(cands, c)
	}
	if d.Candidates != nil {
		d.Candidates = cands
	}
	d.Archived = a
	return d
}
