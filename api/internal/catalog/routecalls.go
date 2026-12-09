package catalog

import "fmt"

// startReach is how many minutes back a series counts as there at the
// window's start.
const startReach = 5

// Broken is whether the counts are no counts: a counter that started over.
func (c RouteCount) Broken() bool { return c.Total < 0 || c.Errors < 0 }

// RouteCallsExprs are the two PromQL reads that count each route's requests
// over the window as whole numbers, by handler and status class: the sum of
// each series' last value in the window, then the sum of the values at the
// window's start, to subtract. A series born inside the window has no value
// at the start and counts whole. increase() missed most of a rare route's
// calls: every platform-api pod starts its own series at the first request,
// and increase() cannot see that first step, so a route called once a day by
// a cronjob read 1.5 in 7 days against 11 (laws/citers, 12-08). A series is
// one pod's counter, so a reset inside one is not expected; one makes the
// difference negative, which RouteCount.Broken says.
//
// Both reads reach startReach past the window's start: a pod that ended just
// before it is in both or in neither. A plain offset finds a series up to 5
// minutes back that the window's read does not, which read -13 (12-09).
//
// Two reads, not one expression: the per-series difference over ~34k series
// ran 3.8 s cold and timed out at the client's 10 s on PROD (12-08, Map
// interface line); summed apart they read in 0.2 s and under 0.1 s.
func RouteCallsExprs(ns string, hours int) [2]string {
	sel := fmt.Sprintf(`http_requests_total{namespace=%q}`, ns)
	return [2]string{
		fmt.Sprintf(`sum by (handler, status) (last_over_time(%s[%dm]))`, sel, hours*60+startReach),
		fmt.Sprintf(`sum by (handler, status) (last_over_time(%s[%dm] offset %dh))`, sel, startReach, hours),
	}
}
