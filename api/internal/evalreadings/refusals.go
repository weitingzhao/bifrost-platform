package evalreadings

import (
	"encoding/json"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"
)

// refusalPostLag is how long after a refusal's first_at its row may be
// posted: the server folds a wall's refusals into one row per minute.
const refusalPostLag = 5 * time.Minute

// routeWallPrefix marks a refusal whose function names no declared wall:
// the server records it under its route.
const routeWallPrefix = "route:"

// refusalType is the event the platform server records its refusals as
// (bus/wallrefusal Type).
const refusalType = "wall.request.refused"

// lawUnknown is the law of a refusal whose wall the map does not declare.
const lawUnknown = "unknown"

// lawNotAWall is the law of a block that no wall stands for: nothing stopped
// anyone, so there is no law to name and no declaration owed (1-plan/I15,
// decided 2026-12-06, letter m_01M9746K9Y). Counted apart from unknown.
const lawNotAWall = "not_a_wall"

// notAWall are the block labels that are no wall, each with why.
var notAWall = map[string]string{
	// The same Change-Id pushed again lands by the newer run.
	"land_refused:superseded": "a newer run of the same change lands it",
	// The pull request was closed; nothing judged the change.
	"land_refused:pull-request-closed": "the pull request was closed",
	// CI faults, counted by the CI line's failure readings (ci_failures).
	"ci_red:reason:PipelineRunTimeout": "the CI run timed out: a CI fault",
	"ci_red:unrecorded":                "the CI run left no failed task: a CI fault",
	// Delivery faults (3-4-verify-release-ci, 2026-12-06): a delivery run
	// that timed out; the console image build, which redoes what the
	// commit's CI built and proved (the wall against a console that does not
	// build is CI's tekton.ci-platform.console), and has failed on hung npm
	// installs; and the Argo sync.
	"deliver_failed:bifrost-deliver-platform/reason:PipelineRunTimeout":      "the delivery run timed out: a delivery fault",
	"deliver_failed:bifrost-deliver-platform-prod/reason:PipelineRunTimeout": "the delivery run timed out: a delivery fault",
	"deliver_failed:bifrost-deliver-platform/build-platform-console":         "the console image build redoes what CI proved: a delivery fault",
	"deliver_failed:bifrost-deliver-platform/gitops-sync":                    "the Argo sync failed: a delivery fault",
}

var lawIDRe = regexp.MustCompile(`^(?:LAW|CORE|ZONE|RULE)-[0-9]+`)

type refusal struct {
	wall, status, actor string
	n                   int
}

// refusals are the wall.request.refused rows whose first_at falls in the window
// (one row per wall, actor, status and route per minute, count refusals).
func (s ledgerSource) refusals(w Window) ([]refusal, error) {
	rows, err := s.ofType(refusalType, w.From, w.To.Add(refusalPostLag))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", refusalType, err)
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

// lawMap is what the map's kept status says about walls and laws: each
// declared wall's law (walls.list) and the wall each block record label
// stands for (walls.blocks_as, "<kind>:<label>").
type lawMap struct {
	laws     map[string]string
	blocksAs map[string]string
	// probes are the walls the map reads as probes (walls.list tier probe);
	// tiered says the map writes a tier at all (map rule 22 on).
	probes map[string]bool
	tiered bool
}

func emptyLawMap() lawMap {
	return lawMap{laws: map[string]string{}, blocksAs: map[string]string{}, probes: map[string]bool{}}
}

// readLawMap parses the map's kept status; empty maps when it keeps no walls.
func readLawMap(raw []byte) (lawMap, error) {
	var doc struct {
		Walls *struct {
			List []struct {
				ID   string `json:"id"`
				Law  string `json:"law"`
				Tier string `json:"tier"`
			} `json:"list"`
			BlocksAs map[string]string `json:"blocks_as"`
		} `json:"walls"`
	}
	m := emptyLawMap()
	if err := json.Unmarshal(raw, &doc); err != nil {
		return m, err
	}
	if doc.Walls == nil {
		return m, nil
	}
	for _, row := range doc.Walls.List {
		if row.ID == "" {
			continue
		}
		if l := lawIDRe.FindString(row.Law); l != "" {
			m.laws[row.ID] = l
		}
		if row.Tier != "" {
			m.tiered = true
		}
		if row.Tier == "probe" {
			m.probes[row.ID] = true
		}
	}
	for label, wall := range doc.Walls.BlocksAs {
		m.blocksAs[label] = wall
	}
	return m, nil
}

// wallOf is the declared wall a block stands for: a refusal names it, the
// other kinds through blocks_as; "" when the map says none.
func (m lawMap) wallOf(kind, label string) string {
	if kind == "refusal" {
		return label
	}
	return m.blocksAs[kind+":"+label]
}

// lawOf is the law of the wall a block stands for; lawNotAWall for a label
// notAWall lists and no wall claims; lawUnknown otherwise.
func (m lawMap) lawOf(kind, label string) string {
	wall := m.wallOf(kind, label)
	if l := m.laws[wall]; l != "" {
		return l
	}
	if _, ok := notAWall[kind+":"+label]; ok && wall == "" {
		return lawNotAWall
	}
	return lawUnknown
}

// unnamed counts the walls with a law that no blocks_as label names: if
// they block, it is only as refusals that they are counted by law.
func (m lawMap) unnamed() int {
	named := map[string]bool{}
	for _, w := range m.blocksAs {
		named[w] = true
	}
	n := 0
	for w := range m.laws {
		if !named[w] {
			n++
		}
	}
	return n
}

// lawWindowCap is the longest window the law_* readings are computed for.
const lawWindowCap = 92 * 24 * time.Hour

// readMapLaws reads the map's kept status; the note says why it is empty.
func (s ledgerSource) readMapLaws() (lawMap, string) {
	empty := emptyLawMap()
	if s.mapStatus == nil {
		return empty, "the map's status is not readable on this platform: every law is unknown"
	}
	raw, err := s.mapStatus()
	if err != nil || raw == nil {
		return empty, "the map has kept no status yet: every law is unknown"
	}
	m, err := readLawMap(raw)
	if err != nil {
		return empty, "the map's status does not read: " + err.Error()
	}
	return m, ""
}

// refusalReadings: wall_blocks of kind refusal (the platform's own handlers
// answering 401, 403, 413 or 429, or a 409 its gate marked, by wall, seat
// and status) and law_blocks
// (every block by the law its wall declares and its kind). Refusals with no
// row in the window are unmeasured, not zero: the server records them only
// from the release that added the recorder on. blocks are the window's
// other wall_blocks (land_refused, ci_red, deliver_failed, prod_refused), which name their
// wall through the map's blocks_as.
func (s ledgerSource) refusalReadings(w Window, blocks []wallBlock) ([]Reading, error) {
	rs, err := s.refusals(w)
	if err != nil {
		return nil, err
	}
	var m lawMap
	var mapNote string
	if w.To.Sub(w.From) <= lawWindowCap {
		m, mapNote = s.readMapLaws()
	}
	out := wallLawReadings(w, rs, blocks, m, mapNote)
	return append(out, tierReadings(w, rs, blocks, m, mapNote)...), nil
}

// wallLawReadings are refusalReadings' wall_blocks of kind refusal and
// law_blocks; m and mapNote are the map as readMapLaws read it (unread for
// windows over lawWindowCap).
func wallLawReadings(w Window, rs []refusal, blocks []wallBlock, m lawMap, mapNote string) []Reading {
	wd := def("event ledger wall.request.refused (the platform server, one row per wall, actor, status and route per minute with count)",
		"sum of count by (wall, seat = actor, status) over rows with first_at in the window; wall is the declared wall id, or route:<METHOD pattern> when the refusing function marks none")
	wd.Version = WallBlocksDefinitionVersion
	ld := def("event ledger wall.request.refused and the wall_blocks of kinds land_refused, ci_red, deliver_failed and prod_refused; the map's kept status (walls.list: each declared wall's law; walls.blocks_as: the wall a block label stands for)",
		"count by (law, kind): a refusal's wall is the one it names, another block's is blocks_as[<kind>:<label>]; law = that wall's law (LAW-n); not_a_wall for the labels no wall stands for (a superseded or closed landing, a CI run that timed out or left no failed task); unknown when there is no wall or the map declares no law for it. Windows over 92 days are not computed")
	ld.Version = LawBlocksDefinitionVersion
	var out []Reading
	if len(rs) == 0 {
		out = append(out, finish(Reading{Name: "wall_blocks", Labels: map[string]string{"kind": "refusal"}, Unit: "count", Window: w, Definition: wd,
			Note: "no wall.request.refused in the window: the platform server records refusals only from the release that added the recorder on"}, false))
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
	for _, k := range keys {
		out = append(out, finish(Reading{Name: "wall_blocks", Labels: map[string]string{"kind": "refusal", "wall": k.wall, "seat": k.actor, "status": k.status},
			Value: count(byWall[k]), Unit: "count", Samples: byWall[k], Window: w, Definition: wd}, false))
	}

	if w.To.Sub(w.From) > lawWindowCap {
		return append(out, finish(Reading{Name: "law_blocks", Unit: "count", Window: w, Definition: ld, Note: "windows over 92 days are not computed"}, false))
	}
	type lk struct{ law, kind string }
	byLaw := map[lk]int{}
	total, matched, notWall := map[string]int{}, map[string]int{}, map[string]int{}
	add := func(kind, label string, n int) {
		law := m.lawOf(kind, label)
		byLaw[lk{law, kind}] += n
		total[kind] += n
		switch law {
		case lawUnknown:
		case lawNotAWall:
			notWall[kind] += n
		default:
			matched[kind] += n
		}
	}
	for _, r := range rs {
		add("refusal", r.wall, r.n)
	}
	for _, b := range blocks {
		add(b.kind, b.wall, 1)
	}
	if len(byLaw) == 0 {
		r := finish(Reading{Name: "law_blocks", Unit: "count", Window: w, Definition: ld,
			Note: "no block in the window; refusals are recorded only from the release that added the recorder on"}, false)
		if len(rs) == 0 && len(blocks) == 0 {
			measuredZero(&r)
		}
		return append(out, r)
	}
	kinds := make([]string, 0, len(total))
	for k := range total {
		kinds = append(kinds, k)
	}
	sort.Strings(kinds)
	parts := make([]string, 0, len(kinds)+2)
	for _, k := range kinds {
		part := fmt.Sprintf("%s %d of %d", k, matched[k], total[k])
		if notWall[k] > 0 {
			part += fmt.Sprintf(" (%d not a wall)", notWall[k])
		}
		parts = append(parts, part)
	}
	lawNote := "blocks whose wall the map declares with a law: " + strings.Join(parts, ", ")
	if mapNote != "" {
		lawNote = mapNote + "; " + lawNote
	} else if len(m.blocksAs) == 0 {
		if len(blocks) > 0 {
			lawNote += "; the map names no blocks_as label yet: every block but a refusal is unknown"
		}
	} else if n := m.unnamed(); n > 0 {
		lawNote += fmt.Sprintf("; %d walls with a law are named by no blocks_as label: they are counted here only when they refuse", n)
	}
	if len(rs) == 0 {
		lawNote += "; no refusal recorded in the window"
	}
	lks := make([]lk, 0, len(byLaw))
	for k := range byLaw {
		lks = append(lks, k)
	}
	sort.Slice(lks, func(i, j int) bool {
		if lks[i].law != lks[j].law {
			return lks[i].law < lks[j].law
		}
		return lks[i].kind < lks[j].kind
	})
	for _, k := range lks {
		out = append(out, finish(Reading{Name: "law_blocks", Labels: map[string]string{"law": k.law, "kind": k.kind}, Value: count(byLaw[k]), Unit: "count",
			Samples: byLaw[k], Window: w, Definition: ld, Note: lawNote}, false))
	}
	return out
}

// LawBlocksDefinitionVersion is law_blocks' own version.
// 2: every wall_blocks kind, labelled by kind; blocks name their wall
// through the map's blocks_as.
// 3: follows wall_blocks 4 (cancelled CI runs are no block).
// 4: follows wall_blocks 5 (adds kind deliver_failed).
// 5: follows wall_blocks 7 and 8 (PROD waits are no block; a claimed failed
// Go test is a block of the wall that claims it).
// 6: labels no wall stands for (notAWall) read law not_a_wall, apart from
// unknown (1-plan/I15).
const LawBlocksDefinitionVersion = "6"
