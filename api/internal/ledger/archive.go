package ledger

import (
	"net/http"
	"slices"
	"strings"
)

// Archive (m_01M966KBDBQS6PRDH5QX56KYSC): a line's page keeps what is done
// apart from what is open and to come. A line puts a round or an item away
// with archived. With ?fold=true the page leaves those out, with past
// rounds, and counts them under archived; without it the page is whole, each
// entry carrying archived. Counts, rollups and percents are computed before
// anything is left out, so archiving changes none of them.

// ArchivedView is what a line's page left out, kind by kind.
type ArchivedView struct {
	// Goals are the archived goals left out of the page's goals.
	// Deprecated: read current_round, backlog and scorecard; removed once the Console reads them (5-approvals/I44).
	Goals  IDCount `json:"goals"`
	Rounds IDCount `json:"rounds"`
	Items  IDCount `json:"items"`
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

// folded is a line's page without what is archived or past: archived
// goals (deprecated, 5-approvals/I44), rounds and items, and past rounds. What is left out is counted, with ids,
// in Archived.
func folded(d LineDetail, latest map[string]Version) LineDetail {
	a := &ArchivedView{Goals: IDCount{IDs: []string{}}, Rounds: IDCount{IDs: []string{}}, Items: IDCount{IDs: []string{}},
		How: "read them without fold (get_ledger archived: true)"}
	goals := []ItemView{}
	for _, g := range d.Goals {
		if g.Archived != "" {
			a.Goals.add(g.ID)
			continue
		}
		goals = append(goals, g)
	}
	d.Goals = goals
	keep := func(in []ItemView) []ItemView {
		out := []ItemView{}
		for _, iv := range in {
			if iv.Archived != "" {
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
	rounds := []RoundView{}
	for _, r := range d.Rounds {
		if r.Archived != "" || r.State == RoundPast {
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
		if latest[c.ID].Archived != "" {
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
