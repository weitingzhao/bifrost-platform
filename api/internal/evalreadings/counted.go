package evalreadings

import "fmt"

// countedRule is countedIn in words, for a reading's definition; c is the counter.
const countedRule = "max_over_time(c[window] @ end) - (c @ start, 0 for a series born in the window), at least 0, per series"

// countedIn is the PromQL of how much each series of the counter sel rose in the window, one value per
// series. platform-api and the workers keep their counters in memory: a new pod's series is born at its
// first event's count, with no 0 before it, so increase() loses that count. Over 7 days PROD runs
// hundreds of pods, and a thing done once per pod reads as never done (2026-12-09: increase() saw 78 of
// the 116 MCP tools called in the week to 12-08). A reset inside one pod's series undercounts it.
func countedIn(sel string, w Window) string {
	peak := fmt.Sprintf("max_over_time(%s[%ds] @ %d)", sel, int(w.To.Sub(w.From).Seconds()), w.To.Unix())
	return fmt.Sprintf("clamp_min(%s - (%s @ %d or %s * 0), 0)", peak, sel, w.From.Unix(), peak)
}
