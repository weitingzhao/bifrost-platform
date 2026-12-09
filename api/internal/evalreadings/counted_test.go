package evalreadings

import (
	"context"
	"strings"
	"sync"
	"testing"
	"time"
)

// Origin: 2026-12-09, the SDK line's task m_01M9E3TQPCFD9DEMY4X5TT5RYM: 7 days of PROD hold 343 pods'
// series of mcp_tool_calls_total and increase() lost the first call of each, so tools called once per
// pod read as never called. A series with no sample at the window's start counts from 0.
func TestCountedInCountsASeriesBornInTheWindow(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 9, 18, 0, 0, 0, time.UTC), 1)
	from, to := itoa(w.From.Unix()), itoa(w.To.Unix())
	want := "clamp_min(max_over_time(c{a=\"b\"}[86400s] @ " + to + ") - (c{a=\"b\"} @ " + from + " or max_over_time(c{a=\"b\"}[86400s] @ " + to + ") * 0), 0)"
	if got := countedIn(`c{a="b"}`, w); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}
}

// The readings that count events ask by countedIn, none by increase() over the window; the only
// increase() left is last_called's [2m], which looks for the minute of a rise.
func TestCounterReadingsDoNotUseIncreaseOverTheWindow(t *testing.T) {
	w := ClosedWindow(time.Now(), 1)
	var mu sync.Mutex
	var asked []string
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		mu.Lock()
		asked = append(asked, expr)
		mu.Unlock()
		return []Sample{{Labels: map[string]string{"tool": "x", "status": "2xx"}, Value: 1}}, nil
	}
	ctx := context.Background()
	mcpToolReadings(ctx, prom, w)
	mcpLineReadings(ctx, prom, nil, w)
	viewReadings(ctx, prom, w)
	skillCallReadings(ctx, prom, w)
	catalogDomainReadings(ctx, prom, w)
	busEventReadings(ctx, prom, w)
	counted := 0
	for _, e := range asked {
		if strings.Contains(e, "clamp_min(max_over_time(") {
			counted++
		}
	}
	if counted != 11 { // calls, bytes, p50; three per line; two views; skills; catalog; bus
		t.Fatalf("%d counted queries of %d: %s", counted, len(asked), strings.Join(asked, "\n"))
	}
	for _, e := range asked {
		if strings.Contains(e, "increase(") && !strings.Contains(e, "[2m]") {
			t.Errorf("use countedIn, increase() loses the first count of a new pod's series: %s", e)
		}
	}
}
