package evalreadings

import (
	"context"
	"fmt"
	"math"
	"sort"
)

// SkillDefinitionVersion is the version of the skill_calls reading.
const SkillDefinitionVersion = "1"

// skillCallReadings: how often each skill was run in the window, from platform-api's
// bifrost_agent_skill_calls_total{skill,vendor} (api/internal/agentthreads/skillcalls.go), which counts the
// heartbeats that name a skill as their tool. A harness whose heartbeat does not name skills is not in it.
//
//	skill_calls{skill,vendor}: round(increase over the window); a skill not run is not listed.
//
// Before the counter is exported the reading is unmeasured, not 0; once it is exported and nothing ran it is a
// measured 0 (absent() tells the two apart).
func skillCallReadings(ctx context.Context, prom Prom, w Window) []Reading {
	const name = "skill_calls"
	d := def("Prometheus bifrost_agent_skill_calls_total of platform-api (api/internal/agentthreads), namespace bifrost-platform-prod",
		"round(increase(bifrost_agent_skill_calls_total[window] @ end)) by skill, vendor")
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
	vals, err := prom(ctx, fmt.Sprintf(`round(sum by (skill, vendor) (increase(%s[%ds] @ %d)))`, sel, span, w.To.Unix()))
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
		absent, err := prom(ctx, fmt.Sprintf(`absent(%s @ %d)`, sel, w.To.Unix()))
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
