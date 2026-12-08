package catalog

import "testing"

// Source: laws/citers read 1.5 calls in 7 days against 11 (1-plan, 12-08):
// a series born inside the window must count from 0, not be extrapolated.
func TestRouteCallsExprCountsSeriesBornInWindow(t *testing.T) {
	got := RouteCallsExpr("ns", 168)
	want := `sum by (handler, status) ((last_over_time(http_requests_total{namespace="ns"}[168h]) - (http_requests_total{namespace="ns"} offset 168h)) or (last_over_time(http_requests_total{namespace="ns"}[168h]) unless (http_requests_total{namespace="ns"} offset 168h)))`
	if got != want {
		t.Fatalf("RouteCallsExpr:\n got %s\nwant %s", got, want)
	}
}
