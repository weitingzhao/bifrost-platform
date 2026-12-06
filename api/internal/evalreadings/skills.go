package evalreadings

import (
	"context"
	"fmt"
	"math"
	"sort"
)

// SkillDefinitionVersion is the version of the skill_calls reading.
// 2: each series counts from 0 when it first appears in the window. The
// counter lives in platform-api's memory, so each new pod's series is born at
// the count of its first skill run; increase() takes that first value as the
// start and dropped it (12-02..12-04: one dataviz run read as none). Not
// exported is now judged over the whole window, not at its end instant, which
// read unmeasured whenever a pod restarted before the end.
const SkillDefinitionVersion = "2"

// skillCallReadings: how often each skill was run in the window, from platform-api's
// bifrost_agent_skill_calls_total{skill,vendor} (api/internal/agentthreads/skillcalls.go), which counts the
// heartbeats that name a skill as their tool. A harness whose heartbeat does not name skills is not in it.
//
//	skill_calls{skill,vendor}: per series, its last value in the window minus its value at the window's start
//	(0 for a series born inside the window), at least 0, summed and rounded; a skill not run is not listed.
//
// A series that was never exported in the window reads unmeasured, not 0; one exported and nothing ran is a
// measured 0 (absent_over_time() tells the two apart). A counter reset inside one pod's series (a container
// restart that keeps the pod name) undercounts that series.
func skillCallReadings(ctx context.Context, prom Prom, w Window) []Reading {
	const name = "skill_calls"
	d := def("Prometheus bifrost_agent_skill_calls_total of platform-api (api/internal/agentthreads), namespace bifrost-platform-prod",
		"round(sum by (skill, vendor) (clamp_min(last_over_time(c[window] @ end) - (c @ start or last_over_time(c[window] @ end) * 0), 0))), c = bifrost_agent_skill_calls_total: each series counted from 0 when it first appears in the window (the counter lives in one pod's memory and is born at its first run's count); a reset inside one pod's series undercounts it")
	d.Version, d.Code = SkillDefinitionVersion, "api/internal/evalreadings/skills.go"
	none := func(note string) []Reading {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: note}, false)}
	}
	if prom == nil {
		return none("Prometheus is not reachable from this platform")
	}
	if outsideRetention(w) {
		return none("Prometheus keeps 10 days")
	}
	span := int(w.To.Sub(w.From).Seconds())
	sel := `bifrost_agent_skill_calls_total{namespace="bifrost-platform-prod"}`
	last := fmt.Sprintf(`last_over_time(%s[%ds] @ %d)`, sel, span, w.To.Unix())
	vals, err := prom(ctx, fmt.Sprintf(`round(sum by (skill, vendor) (clamp_min(%s - (%s @ %d or %s * 0), 0)))`, last, sel, w.From.Unix(), last))
	if err != nil {
		return none("Prometheus query failed: " + err.Error())
	}
	var out []Reading
	for _, s := range vals {
		skill := s.Labels["skill"]
		n := int(math.Round(s.Value))
		if skill == "" || n == 0 {
			continue
		}
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"skill": skill, "vendor": s.Labels["vendor"]}, Value: count(n), Unit: "count", Samples: n, Window: w, Definition: d}, false))
	}
	if len(out) == 0 {
		absent, err := prom(ctx, fmt.Sprintf(`absent_over_time(%s[%ds] @ %d)`, sel, span, w.To.Unix()))
		if err != nil {
			return none("Prometheus query failed: " + err.Error())
		}
		if len(absent) > 0 {
			return none("bifrost_agent_skill_calls_total is not exported yet")
		}
		v := 0.0
		return []Reading{{Name: name, Unit: "count", Window: w, Definition: d, Value: &v, Status: StatusOK, Provenance: "system", Note: "no skill was run in the window"}}
	}
	sort.SliceStable(out, func(i, j int) bool {
		a, b := out[i].Labels, out[j].Labels
		if a["skill"] != b["skill"] {
			return a["skill"] < b["skill"]
		}
		return a["vendor"] < b["vendor"]
	})
	return out
}
