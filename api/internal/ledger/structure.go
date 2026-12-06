package ledger

import (
	"slices"
	"sort"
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

// structure reads the hierarchy's gaps from the ledger as it stands.
func structure(latest map[string]Version, all map[string][]Version) Structure {
	s := Structure{ItemsWithoutGoal: StructureCount{IDs: []string{}}, ItemsOutsideRoundGoal: StructureCount{IDs: []string{}},
		ParentNotGoal: StructureCount{IDs: []string{}}, Dangling: StructureCount{IDs: []string{}}, RoundsNotOneGoal: []StructureRound{}}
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
			if v.Parent == "" || len(v.Goals) > 1 {
				s.RoundsNotOneGoal = append(s.RoundsNotOneGoal, StructureRound{ID: id, CreatedAt: firstAt(all[id]), Goals: nonNil(v.Goals)})
			}
		}
		if dangling {
			s.Dangling.add(id)
		}
	}
	return s
}
