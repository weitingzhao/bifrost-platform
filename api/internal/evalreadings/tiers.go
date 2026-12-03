package evalreadings

import "sort"

// TierDefinitionVersion is the wall_tier_mismatch and probe_* readings'
// version.
const TierDefinitionVersion = "1"

// probeRecordNote is why probe_hits and probe_misses are unmeasured: no
// event carries a probe's hits or the times it could not measure.
const probeRecordNote = "nothing records a probe's hits or misses yet: the map lists the probes (walls.list tier probe), no event carries what they found"

// tierReadings: the two tiers of a machine check (LAW-17 六 4), beside the
// blocks' wall_blocks and law_wait_*:
//   - wall_tier_mismatch{wall, kind}: block records in the window whose wall
//     the map reads as a probe (a refusal names its wall, another block names
//     it through blocks_as): a probe that stopped someone is read as a block;
//   - probe_hits, probe_misses: what the probes found and the times they
//     could not measure; unmeasured while nothing records them.
//
// guard_blocks name a preflight rule, not a wall, so they are not matched.
func tierReadings(w Window, rs []refusal, blocks []wallBlock, m lawMap, mapNote string) []Reading {
	md := def("event ledger wall.request.refused and the wall_blocks of kinds land_refused, ci_red, deliver_failed and prod_refused; the map's kept status (walls.list tier, walls.blocks_as)",
		"count by (wall, kind) of the blocks whose wall the map's walls.list marks tier probe; a refusal's wall is the one it names, another block's is blocks_as[<kind>:<label>]. Windows over 92 days are not computed")
	md.Version, md.Code = TierDefinitionVersion, "api/internal/evalreadings/tiers.go"
	pd := def("none yet: no event records a probe's result", "count of probe findings by wall")
	pd.Version, pd.Code = TierDefinitionVersion, "api/internal/evalreadings/tiers.go"
	nd := def("none yet: no event records a probe's result", "count of the times a probe could not measure (error, timeout, no data), by wall")
	nd.Version, nd.Code = TierDefinitionVersion, "api/internal/evalreadings/tiers.go"
	out := []Reading{
		finish(Reading{Name: "probe_hits", Unit: "count", Window: w, Definition: pd, Note: probeRecordNote}, false),
		finish(Reading{Name: "probe_misses", Unit: "count", Window: w, Definition: nd, Note: probeRecordNote}, false),
	}
	note := ""
	switch {
	case w.To.Sub(w.From) > lawWindowCap:
		note = "windows over 92 days are not computed"
	case mapNote != "":
		note = mapNote
	case !m.tiered:
		note = "the map's kept status writes no tier yet (map rule 22): no wall is read as a probe"
	}
	if note != "" {
		return append(out, finish(Reading{Name: "wall_tier_mismatch", Unit: "count", Window: w, Definition: md, Note: note}, false))
	}
	type key struct{ wall, kind string }
	got := map[key]int{}
	for _, r := range rs {
		if wall := m.wallOf("refusal", r.wall); m.probes[wall] {
			got[key{wall, "refusal"}] += r.n
		}
	}
	for _, b := range blocks {
		if wall := m.wallOf(b.kind, b.wall); m.probes[wall] {
			got[key{wall, b.kind}]++
		}
	}
	if len(got) == 0 {
		r := finish(Reading{Name: "wall_tier_mismatch", Unit: "count", Window: w, Definition: md}, false)
		measuredZero(&r)
		return append(out, r)
	}
	keys := make([]key, 0, len(got))
	for k := range got {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].wall != keys[j].wall {
			return keys[i].wall < keys[j].wall
		}
		return keys[i].kind < keys[j].kind
	})
	for _, k := range keys {
		out = append(out, finish(Reading{Name: "wall_tier_mismatch", Labels: map[string]string{"wall": k.wall, "kind": k.kind},
			Value: count(got[k]), Unit: "count", Samples: got[k], Window: w, Definition: md,
			Note: "a wall declared or read as a probe stopped someone: read it as a block (LAW-17 六)"}, false))
	}
	return out
}
