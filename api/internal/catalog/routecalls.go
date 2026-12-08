package catalog

import "fmt"

// RouteCallsExpr is the PromQL that counts each route's requests over the
// window as whole numbers, by handler and status class: per series, its last
// value in the window less its value at the window's start, and the whole last
// value for a series born inside it. increase() missed most of a rare route's
// calls: every platform-api pod starts its own series at the first request,
// and increase() cannot see that first step, so a route called once a day by
// a cronjob read 1.5 in 7 days against 11 (laws/citers, 12-08). A series is
// one pod's counter, so a reset inside one is not expected.
func RouteCallsExpr(ns string, hours int) string {
	sel := fmt.Sprintf(`http_requests_total{namespace=%q}`, ns)
	last := fmt.Sprintf(`last_over_time(%s[%dh])`, sel, hours)
	start := fmt.Sprintf(`(%s offset %dh)`, sel, hours)
	return fmt.Sprintf(`sum by (handler, status) ((%s - %s) or (%s unless %s))`, last, start, last, start)
}
