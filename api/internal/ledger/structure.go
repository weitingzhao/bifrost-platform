package ledger

import (
	"slices"
	"sort"
	"strings"
	"time"
)

// Structure counts the entries that do not fit the ledger's hierarchy, each
// kind apart with its ids (LAW-18 一 s10). Writes refuse the dangling and
// mis-kinded references and an item in another goal's round (refsFit,
// roundFits), so those count what was written before the refusals. Dropped
// and handed-over items are left out.
type Structure struct {
	// ItemsWithoutGoal are items that name no parent.
	ItemsWithoutGoal StructureCount `json:"items_without_goal"`
	// ItemsOutsideRoundGoal are items in a round whose goal, or goals, do
	// not include the item's parent.
	ItemsOutsideRoundGoal StructureCount `json:"items_outside_round_goal"`
	// ParentNotGoal are standards, rounds and items whose parent is an
	// entry of another kind.
	ParentNotGoal StructureCount `json:"parent_not_goal"`
	// Dangling are entries naming as parent, round, goals, standards or
	// includes an id that holds no entry.
	Dangling StructureCount `json:"dangling"`
	// RoundsNotOneGoal are rounds without a parent goal, or listing more
	// than one goal, each with when it was first written; a reader counts
	// those after the date it cares about.
	RoundsNotOneGoal []StructureRound `json:"rounds_not_one_goal"`
	// WaitCycles are groups of open items that wait on one another round a
	// cycle, by wait.on and delivered_by (an item delivered by another waits
	// on it); each group sorted, the groups by their first id.
	WaitCycles [][]string `json:"wait_cycles"`
	// SeatWaitPairs are two lines each with an open item waiting on the
	// other line (wait.on a seat or another line's item, delivered_by, a
	// request on the Owner counts for owner): reported, not judged a cycle,
	// since the items may be unrelated.
	SeatWaitPairs []SeatWaitPair `json:"seat_wait_pairs"`
	// WaitsUnowned are open items that wait on words alone: waiting_on with
	// no wait (so no due time and no one to call) and no request. Nothing
	// makes such a wait end.
	WaitsUnowned StructureCount `json:"waits_unowned"`
	// RoundsDueNotStarted are rounds whose planned_start has passed with no
	// started and no ended written: the line has not opened them, so they
	// read scheduled and a page puts work under way in Next (10-cockpit/R5,
	// 12-06). Reported, never read as current: started is the line's word.
	RoundsDueNotStarted StructureCount `json:"rounds_due_not_started"`
}

// SeatWaitPair is two lines that wait on each other, and which items do.
type SeatWaitPair struct {
	Lines [2]string `json:"lines"`
	// Items are the open items behind the two directions: Items[0] are the
	// first line's items waiting on the second, Items[1] the other way.
	Items [2][]string `json:"items"`
}

// StructureCount is how many entries, and which.
type StructureCount struct {
	Count int      `json:"count"`
	IDs   []string `json:"ids"`
}

// StructureRound is a round not tied to one goal and when it was created.
type StructureRound struct {
	ID        string    `json:"id"`
	CreatedAt time.Time `json:"created_at"`
	Goals     []string  `json:"goals"`
}

func (c *StructureCount) add(id string) {
	c.Count++
	c.IDs = append(c.IDs, id)
}

// structure reads the hierarchy's gaps from the ledger as it stands at at.
func structure(latest map[string]Version, all map[string][]Version, at time.Time) Structure {
	s := Structure{ItemsWithoutGoal: StructureCount{IDs: []string{}}, ItemsOutsideRoundGoal: StructureCount{IDs: []string{}},
		ParentNotGoal: StructureCount{IDs: []string{}}, Dangling: StructureCount{IDs: []string{}}, RoundsNotOneGoal: []StructureRound{},
		WaitsUnowned: StructureCount{IDs: []string{}}, RoundsDueNotStarted: StructureCount{IDs: []string{}}}
	ids := make([]string, 0, len(latest))
	for id := range latest {
		ids = append(ids, id)
	}
	sort.Slice(ids, func(i, j int) bool { return idLess(ids[i], ids[j]) })
	for _, id := range ids {
		v := latest[id]
		if v.Kind == KindItem && (v.Dropped != "" || v.HandedTo != nil) {
			continue
		}
		dangling := false
		missing := func(ref string) {
			if _, ok := latest[ref]; !ok {
				dangling = true
			}
		}
		if v.Parent != "" {
			missing(v.Parent)
			if p, ok := latest[v.Parent]; ok && p.Kind != KindGoal && (v.Kind == KindItem || v.Kind == KindStandard || v.Kind == KindRound) {
				s.ParentNotGoal.add(id)
			}
		}
		switch v.Kind {
		case KindItem:
			if v.Wait != nil {
				for _, o := range v.Wait.On {
					if itemRE.MatchString(o) {
						missing(o)
					}
				}
			}
			if v.WaitingOn != "" && v.Wait == nil && v.Request == "" {
				s.WaitsUnowned.add(id)
			}
			if v.Parent == "" {
				s.ItemsWithoutGoal.add(id)
			}
			if v.Round != "" {
				missing(v.Round)
				if r, ok := latest[v.Round]; ok && v.Parent != "" {
					if r.Parent != "" && r.Parent != v.Parent || r.Parent == "" && len(r.Goals) > 0 && !slices.Contains(r.Goals, v.Parent) {
						s.ItemsOutsideRoundGoal.add(id)
					}
				}
			}
		case KindStandard:
			if v.DeferredTo != "" {
				missing(v.DeferredTo)
			}
		case KindRound:
			for _, ref := range append(append(append([]string{}, v.Goals...), v.Standards...), v.Includes...) {
				missing(ref)
			}
			if v.PlannedStart != nil && !v.PlannedStart.After(at) && v.Started == nil && v.Ended == nil {
				s.RoundsDueNotStarted.add(id)
			}
			if v.Parent == "" || len(v.Goals) > 1 {
				s.RoundsNotOneGoal = append(s.RoundsNotOneGoal, StructureRound{ID: id, CreatedAt: firstAt(all[id]), Goals: nonNil(v.Goals)})
			}
		}
		if dangling {
			s.Dangling.add(id)
		}
	}
	s.WaitCycles, s.SeatWaitPairs = waitGraph(latest, ids)
	return s
}

// waitGraph joins the open items' waits into a graph: an item points at the
// items its wait.on names and at those it is delivered by, and its line at
// the seats those name. It answers the item cycles (Tarjan's strongly
// connected components of more than one item, or an item on itself) and the
// pairs of lines pointing at each other. ids come sorted.
func waitGraph(latest map[string]Version, ids []string) ([][]string, []SeatWaitPair) {
	open := func(id string) bool {
		v, ok := latest[id]
		return ok && v.Kind == KindItem && v.Dropped == "" && v.HandedTo == nil
	}
	next := map[string][]string{}
	type lineEdge struct{ from, to string }
	seatItems := map[lineEdge][]string{}
	seat := func(from, to, item string) {
		if from == to {
			return
		}
		k := lineEdge{from, to}
		if !slices.Contains(seatItems[k], item) {
			seatItems[k] = append(seatItems[k], item)
		}
	}
	for _, id := range ids {
		if !open(id) {
			continue
		}
		v := latest[id]
		var on []string
		if v.Wait != nil {
			on = v.Wait.On
		}
		for _, o := range append(append([]string{}, on...), v.DeliveredBy...) {
			if itemRE.MatchString(o) {
				if open(o) {
					next[id] = append(next[id], o)
					seat(v.Line, latest[o].Line, id)
				}
				continue
			}
			seat(v.Line, o, id)
		}
		if v.Request != "" {
			seat(v.Line, "owner", id)
		}
	}
	// Tarjan, iterating ids in order so the answer is stable.
	index, low, onStack := map[string]int{}, map[string]int{}, map[string]bool{}
	var stack []string
	var cycles [][]string
	n := 0
	var visit func(string)
	visit = func(v string) {
		index[v], low[v] = n, n
		n++
		stack = append(stack, v)
		onStack[v] = true
		for _, w := range next[v] {
			if _, seen := index[w]; !seen {
				visit(w)
				low[v] = min(low[v], low[w])
			} else if onStack[w] {
				low[v] = min(low[v], index[w])
			}
		}
		if low[v] != index[v] {
			return
		}
		var comp []string
		for {
			w := stack[len(stack)-1]
			stack = stack[:len(stack)-1]
			onStack[w] = false
			comp = append(comp, w)
			if w == v {
				break
			}
		}
		if len(comp) > 1 || slices.Contains(next[v], v) {
			sort.Slice(comp, func(i, j int) bool { return lineIDLess(comp[i], comp[j]) })
			cycles = append(cycles, comp)
		}
	}
	for _, id := range ids {
		if _, seen := index[id]; !seen && len(next[id]) > 0 {
			visit(id)
		}
	}
	sort.Slice(cycles, func(i, j int) bool { return lineIDLess(cycles[i][0], cycles[j][0]) })
	var pairs []SeatWaitPair
	for k, items := range seatItems {
		if k.from > k.to {
			continue
		}
		back, ok := seatItems[lineEdge{k.to, k.from}]
		if !ok {
			continue
		}
		pairs = append(pairs, SeatWaitPair{Lines: [2]string{k.from, k.to}, Items: [2][]string{items, back}})
	}
	sort.Slice(pairs, func(i, j int) bool {
		a, b := pairs[i].Lines, pairs[j].Lines
		return a[0] < b[0] || a[0] == b[0] && a[1] < b[1]
	})
	if cycles == nil {
		cycles = [][]string{}
	}
	if pairs == nil {
		pairs = []SeatWaitPair{}
	}
	return cycles, pairs
}

// lineIDLess orders ids of several lines: by line, then as idLess does.
func lineIDLess(a, b string) bool {
	la, _, _ := strings.Cut(a, "/")
	lb, _, _ := strings.Cut(b, "/")
	if la != lb {
		return la < lb
	}
	return idLess(a, b)
}
