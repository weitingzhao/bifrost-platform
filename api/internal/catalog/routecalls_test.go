package catalog

import "testing"

// Source: laws/citers read 1.5 calls in 7 days against 11 (1-plan, 12-08),
// then the per-series expression timed out on PROD (Map interface line,
// 12-08): the last values and the start values are read apart and
// subtracted, a series born inside the window counting from 0.
func TestRouteCallsExprsReadLastAndStartApart(t *testing.T) {
	got := RouteCallsExprs("ns", 168)
	want := [2]string{
		`sum by (handler, status) (last_over_time(http_requests_total{namespace="ns"}[10085m]))`,
		`sum by (handler, status) (last_over_time(http_requests_total{namespace="ns"}[5m] offset 168h))`,
	}
	if got != want {
		t.Fatalf("RouteCallsExprs:\n got %q\nwant %q", got, want)
	}
}
