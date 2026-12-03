package evalreadings

import (
	"sort"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// ProdWaitDefinitionVersion is prod_wait_minutes' own version.
const ProdWaitDefinitionVersion = "1"

// prodWaitReadings: prod_wait_minutes{condition}, the minutes the PROD
// head-release judgement (prod_release_judged) held a platform commit on a
// condition that waits on a state (prodWaits: a free release window, a
// settled STG or PROD run). A wait is no wall (walls rule 17), so it is not in
// wall_blocks; its cost is time, counted here (1-plan/I15). Per commit and
// condition, the wait runs from the first judgement in the window that names
// the condition failing to the first later judgement of the same commit that
// does not (or, with none, the last that does); the reading sums the waits of
// the window's commits, samples counting them.
func prodWaitReadings(judged []eventlog.Row, w Window) []Reading {
	d := def("event ledger prod_release_judged (record.at, record.to, record.failing), conditions window_free, prod_settled, stg_settled (and soaked, spaced, in_hours in older records)",
		"sum over (commit, condition) of the time from the first judgement in the window naming the condition failing to the first later judgement of the commit not naming it, else its last judgement naming it; minutes")
	d.Version = ProdWaitDefinitionVersion
	type judgement struct {
		at      time.Time
		failing map[string]bool
	}
	byCommit := map[string][]judgement{}
	for _, r := range judged {
		rec, _ := r.Body["record"].(map[string]any)
		if rec == nil {
			continue
		}
		at, ok := instant(rec, "at")
		if !ok || !in(at, w) {
			continue
		}
		j := judgement{at: at, failing: map[string]bool{}}
		for _, c := range strList(rec, "failing") {
			j.failing[c] = true
		}
		commit := str(rec, "to")
		byCommit[commit] = append(byCommit[commit], j)
	}
	minutes, samples := map[string]float64{}, map[string]int{}
	for _, js := range byCommit {
		sort.Slice(js, func(a, b int) bool { return js[a].at.Before(js[b].at) })
		for c := range prodWaits {
			for i := 0; i < len(js); i++ {
				if !js[i].failing[c] {
					continue
				}
				start, end := js[i].at, js[i].at
				for i+1 < len(js) {
					i++
					end = js[i].at
					if !js[i].failing[c] {
						break
					}
				}
				minutes[c] += end.Sub(start).Minutes()
				samples[c]++
			}
		}
	}
	if len(samples) == 0 {
		// prod_release_judged records every judgement: no wait is a measured zero.
		r := finish(Reading{Name: "prod_wait_minutes", Unit: "minutes", Window: w, Definition: d}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	conds := make([]string, 0, len(samples))
	for c := range samples {
		conds = append(conds, c)
	}
	sort.Strings(conds)
	out := make([]Reading, 0, len(conds))
	for _, c := range conds {
		v := minutes[c]
		out = append(out, finish(Reading{Name: "prod_wait_minutes", Labels: map[string]string{"condition": c}, Value: &v, Unit: "minutes",
			Samples: samples[c], Window: w, Definition: d}, false))
	}
	return out
}
