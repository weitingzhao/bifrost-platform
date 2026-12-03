package evalreadings

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"time"
)

// refusalPostLag is how long after a refusal's first_at its row may be
// posted: the server folds a wall's refusals into one row per minute.
const refusalPostLag = 5 * time.Minute

// routeWallPrefix marks a refusal whose function names no declared wall:
// the server records it under its route.
const routeWallPrefix = "route:"

// lawUnknown is the law of a refusal whose wall the map does not declare.
const lawUnknown = "unknown"

var lawIDRe = regexp.MustCompile(`^(?:LAW|CORE|ZONE|RULE)-[0-9]+`)

type refusal struct {
	wall, status, actor string
	n                   int
}

// refusals are the wall.refused rows whose first_at falls in the window
// (one row per wall, actor, status and route per minute, count refusals).
func (s ledgerSource) refusals(w Window) ([]refusal, error) {
	rows, err := s.ofType("wall.refused", w.From, w.To.Add(refusalPostLag))
	if err != nil {
		return nil, fmt.Errorf("wall.refused: %w", err)
	}
	var out []refusal
	for _, r := range rows {
		b := r.Body
		at, ok := instant(b, "first_at")
		if !ok {
			at = r.At
		}
		if !in(at, w) {
			continue
		}
		n, ok := num(b, "count")
		if !ok || n < 1 {
			n = 1
		}
		status := str(b, "status")
		if status == "" {
			if c, ok := num(b, "status"); ok {
				status = strconv.Itoa(c)
			}
		}
		actor := str(b, "actor")
		if actor == "" {
			actor = "anonymous"
		}
		out = append(out, refusal{wall: str(b, "wall"), status: status, actor: actor, n: n})
	}
	return out, nil
}

// wallLaws maps a declared wall id to its law (LAW-n) from the map's kept
// status (walls.list); nil when the map has kept no status.
func wallLaws(raw []byte) (map[string]string, error) {
	var doc struct {
		Walls *struct {
			List []struct {
				ID  string `json:"id"`
				Law string `json:"law"`
			} `json:"list"`
		} `json:"walls"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil {
		return nil, err
	}
	out := map[string]string{}
	if doc.Walls == nil {
		return out, nil
	}
	for _, row := range doc.Walls.List {
		if row.ID == "" {
			continue
		}
		if m := lawIDRe.FindString(row.Law); m != "" {
			out[row.ID] = m
		}
	}
	return out, nil
}

// refusalReadings: wall_blocks of kind refusal (the platform's own handlers
// answering 401, 403, 413 or 429, by wall, seat and status) and law_blocks
// (the same refusals by the law their wall declares). No row in the window
// is unmeasured, not zero: the server records refusals only from the
// release that added the recorder on.
func (s ledgerSource) refusalReadings(w Window) ([]Reading, error) {
	wd := def("event ledger wall.refused (the platform server, one row per wall, actor, status and route per minute with count)",
		"sum of count by (wall, seat = actor, status) over rows with first_at in the window; wall is the declared wall id, or route:<METHOD pattern> when the refusing function marks none")
	wd.Version = WallBlocksDefinitionVersion
	ld := def("event ledger wall.refused, and the map's kept status (walls.list: each declared wall's law)",
		"sum of count by the law the refusal's wall declares (LAW-n); unknown when the wall is a route: wall or the map declares no law for it. Only refusals: the other wall_blocks kinds name no declared wall")
	ld.Version = LawBlocksDefinitionVersion
	rs, err := s.refusals(w)
	if err != nil {
		return nil, err
	}
	if len(rs) == 0 {
		note := "no wall.refused in the window: the platform server records refusals only from the release that added the recorder on"
		return []Reading{
			finish(Reading{Name: "wall_blocks", Labels: map[string]string{"kind": "refusal"}, Unit: "count", Window: w, Definition: wd, Note: note}, false),
			finish(Reading{Name: "law_blocks", Unit: "count", Window: w, Definition: ld, Note: note}, false),
		}, nil
	}
	type key struct{ wall, actor, status string }
	byWall := map[key]int{}
	for _, r := range rs {
		byWall[key{r.wall, r.actor, r.status}] += r.n
	}
	keys := make([]key, 0, len(byWall))
	for k := range byWall {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		a, b := keys[i], keys[j]
		if a.wall != b.wall {
			return a.wall < b.wall
		}
		if a.actor != b.actor {
			return a.actor < b.actor
		}
		return a.status < b.status
	})
	out := make([]Reading, 0, len(keys)+4)
	for _, k := range keys {
		out = append(out, finish(Reading{Name: "wall_blocks", Labels: map[string]string{"kind": "refusal", "wall": k.wall, "seat": k.actor, "status": k.status},
			Value: count(byWall[k]), Unit: "count", Samples: byWall[k], Window: w, Definition: wd}, false))
	}

	var laws map[string]string
	lawNote := ""
	if s.mapStatus == nil {
		lawNote = "the map's status is not readable on this platform: every law is unknown"
	} else if raw, err := s.mapStatus(); err != nil || raw == nil {
		lawNote = "the map has kept no status yet: every law is unknown"
	} else if laws, err = wallLaws(raw); err != nil {
		lawNote = "the map's status does not read: " + err.Error()
	}
	byLaw := map[string]int{}
	total, matched := 0, 0
	for _, r := range rs {
		total += r.n
		law := laws[r.wall]
		if law == "" {
			law = lawUnknown
		} else {
			matched += r.n
		}
		byLaw[law] += r.n
	}
	if lawNote == "" {
		lawNote = fmt.Sprintf("%d of %d refusals have a wall the map declares with a law", matched, total)
	}
	names := make([]string, 0, len(byLaw))
	for k := range byLaw {
		names = append(names, k)
	}
	sort.Strings(names)
	for _, law := range names {
		out = append(out, finish(Reading{Name: "law_blocks", Labels: map[string]string{"law": law}, Value: count(byLaw[law]), Unit: "count",
			Samples: byLaw[law], Window: w, Definition: ld, Note: lawNote}, false))
	}
	return out, nil
}

// LawBlocksDefinitionVersion is law_blocks' own version.
const LawBlocksDefinitionVersion = "1"
