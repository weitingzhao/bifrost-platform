package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// 2026-12-04, the UI line's brief-use block: #brief blocks read and Console pages opened, counted from the
// X-Bifrost-View header (httpmetrics). Before the counters reach PROD both read unmeasured, not 0; once
// exported, a window with no view is a measured 0.
func TestViewReadings(t *testing.T) {
	w := ClosedWindow(time.Now(), 1) // inside Prometheus retention whenever the test runs
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent(") {
			return nil, nil
		}
		if strings.Contains(expr, "brief_block_reads_total") {
			return []Sample{
				{Labels: map[string]string{"block": "ci", "harness": "claude"}, Value: 6.9},
				{Labels: map[string]string{"block": "line-plan", "harness": "console"}, Value: 0},
			}, nil
		}
		return nil, nil
	}
	got := map[string]Reading{}
	for _, r := range viewReadings(context.Background(), prom, w) {
		got[r.Name+"|"+r.Labels["block"]] = r
	}
	if r := got["brief_block_reads|ci"]; r.Value == nil || *r.Value != 7 || r.Labels["harness"] != "claude" {
		t.Fatalf("ci block: %+v", got)
	}
	if _, ok := got["brief_block_reads|line-plan"]; ok {
		t.Fatalf("a zero row is left out: %+v", got)
	}
	if r := got["console_page_views|"]; r.Value == nil || *r.Value != 0 || r.Status != StatusOK {
		t.Fatalf("exported with no view is a measured 0: %+v", r)
	}
	notExported := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent(") {
			return []Sample{{Value: 1}}, nil
		}
		return nil, nil
	}
	for _, r := range viewReadings(context.Background(), notExported, w) {
		if r.Value != nil || !strings.Contains(r.Note, "not exported yet") {
			t.Fatalf("not exported must be unmeasured: %+v", r)
		}
	}
}
