package agentthreads

import (
	"fmt"
	"sort"
	"strings"
	"sync"
)

// Skill calls (UI pilot, 2026-12-04): a harness's heartbeat names a skill it runs as the tool "Skill:<name>"
// on its before_tool beat (thread-heartbeat.js), and each stored beat that does is counted here:
//
//	bifrost_agent_skill_calls_total{skill,vendor}   counter
//
// A reading only: it decides nothing and blocks nothing. Labels stay bounded: vendor is one of Vendors or
// "other"; the first maxSkillLabels names are kept by name, any later one counts as "other".
const (
	skillToolPrefix = "Skill:"
	maxSkillLabels  = 200
)

type skillKey struct{ skill, vendor string }

var (
	skillMu    sync.Mutex
	skillCalls = map[skillKey]int64{}
	skillNames = map[string]bool{}
)

// countSkill files one stored beat that names a skill; any other beat is not counted.
func countSkill(b Beat) {
	if b.Event != BeforeTool || !strings.HasPrefix(b.Tool, skillToolPrefix) {
		return
	}
	name := strings.TrimPrefix(b.Tool, skillToolPrefix)
	if name == "" {
		return
	}
	vendor := "other"
	for _, v := range Vendors {
		if v == b.Vendor {
			vendor = v
		}
	}
	skillMu.Lock()
	defer skillMu.Unlock()
	if !skillNames[name] {
		if len(skillNames) >= maxSkillLabels {
			name = "other"
		} else {
			skillNames[name] = true
		}
	}
	skillCalls[skillKey{name, vendor}]++
}

func writeSkillCalls(b *strings.Builder) {
	skillMu.Lock()
	keys := make([]skillKey, 0, len(skillCalls))
	for k := range skillCalls {
		keys = append(keys, k)
	}
	vals := make(map[skillKey]int64, len(keys))
	for _, k := range keys {
		vals[k] = skillCalls[k]
	}
	skillMu.Unlock()
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].skill != keys[j].skill {
			return keys[i].skill < keys[j].skill
		}
		return keys[i].vendor < keys[j].vendor
	})
	b.WriteString("# HELP bifrost_agent_skill_calls_total Skills run by agent harnesses, as their heartbeats name them, by skill and vendor\n")
	b.WriteString("# TYPE bifrost_agent_skill_calls_total counter\n")
	for _, k := range keys {
		fmt.Fprintf(b, "bifrost_agent_skill_calls_total{skill=%q,vendor=%q} %d\n", k.skill, k.vendor, vals[k])
	}
}
