package evalreadings

import (
	"context"
	"os"
	"testing"
	"time"
)

// The package's Prometheus tests read fixed windows from 2026-11-14 to 11-22;
// the retention clock stands just after them.
func TestMain(m *testing.M) {
	promNow = func() time.Time { return time.Date(2026, 11, 23, 0, 0, 0, 0, time.UTC) }
	os.Exit(m.Run())
}

// Origin: the metrics line's inventory 2026-12-02 (TD-609). The retention check looked only at the window's length,
// so a 7-day window from three weeks ago passed it and alert_activations reported "0, no alert was active" for days
// Prometheus no longer holds. A window that starts before the retention edge is unmeasured.
func TestPrometheusReadingsOutsideRetention(t *testing.T) {
	asked := 0
	prom := func(context.Context, string) ([]Sample, error) { asked++; return nil, nil }
	edge := promNow().Add(-promRetention)
	old := ClosedWindow(edge.AddDate(0, 0, 3), 7) // starts four days before the edge
	for _, rs := range [][]Reading{
		alertActivationReadings(context.Background(), prom, old),
		busEventReadings(context.Background(), prom, old),
		promGapReadings(context.Background(), prom, old),
	} {
		if len(rs) != 1 || rs[0].Status != StatusUnmeasured || rs[0].Value != nil {
			t.Fatalf("old window: %+v", rs)
		}
	}
	if asked != 0 {
		t.Fatalf("Prometheus was asked %d times about a window it no longer holds", asked)
	}
	// Control: the same reading for a window inside retention is measured (TestAlertActivations' shape, no series → 0).
	inside := ClosedWindow(promNow(), 7)
	if rs := alertActivationReadings(context.Background(), prom, inside); len(rs) != 1 || rs[0].Status != StatusOK || *rs[0].Value != 0 {
		t.Fatalf("inside window: %+v", rs)
	}
}

// Origin: the metrics line's inventory 2026-12-02 (TD-609): a success ratio from one run was reported ok as 0 or 1.
// Under RatioMinSamples runs it is too_few; at RatioMinSamples it is given.
func TestRatioFloor(t *testing.T) {
	v := 0.8
	under := finish(Reading{Name: "ci_success_ratio", Value: &v, Samples: RatioMinSamples - 1, MinSamples: RatioMinSamples}, false)
	if under.Status != StatusTooFew || under.Value != nil {
		t.Fatalf("under the floor: %+v", under)
	}
	v = 0.8
	at := finish(Reading{Name: "ci_success_ratio", Value: &v, Samples: RatioMinSamples, MinSamples: RatioMinSamples}, false)
	if at.Status != StatusOK || *at.Value != 0.8 {
		t.Fatalf("at the floor: %+v", at)
	}
}
