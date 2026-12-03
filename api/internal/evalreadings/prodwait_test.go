package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// 2026-12-03, 1-plan/I15: window_free and prod_settled were counted as
// prod_refused blocks with no law; they wait on a state. They leave
// wall_blocks and are measured in minutes here.
func TestProdWaitsAreMinutesNotBlocks(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	at := func(m int) time.Time { return day.From.Add(time.Hour + time.Duration(m)*time.Minute) }
	judge := func(m int, to string, failing ...string) eventlog.Row {
		f := make([]any, len(failing))
		for i, x := range failing {
			f[i] = x
		}
		return eventlog.Row{Body: map[string]any{"result": "wait", "record": map[string]any{"at": at(m).Format(time.RFC3339), "to": to, "failing": f, "would_release": len(failing) == 0}}}
	}
	judged := []eventlog.Row{
		judge(0, "c1", "window_free", "ci_strict"),
		judge(5, "c1", "window_free"),
		judge(12, "c1"),                 // window_free waited 12 minutes
		judge(20, "c2", "prod_settled"), // last judgement of c2: no wait counted beyond it
		judge(30, "c3", "prod_settled"),
		judge(33, "c3", "prod_settled"), // 3 minutes
	}
	got := map[string]float64{}
	n := map[string]int{}
	for _, r := range prodWaitReadings(judged, day) {
		got[r.Labels["condition"]] = *r.Value
		n[r.Labels["condition"]] = r.Samples
	}
	if got["window_free"] != 12 || n["window_free"] != 1 || got["prod_settled"] != 3 || n["prod_settled"] != 2 || len(got) != 2 {
		t.Fatalf("minutes %v samples %v", got, n)
	}
	for _, b := range wallBlocks(nil, judged, nil, day) {
		if prodWaits[b.wall] {
			t.Fatalf("a wait counted as a block: %+v", b)
		}
	}
	// Control: the gate in the same judgement is still a block.
	if bs := wallBlocks(nil, judged, nil, day); len(bs) != 1 || bs[0].wall != "ci_strict" {
		t.Fatalf("blocks %+v", bs)
	}
}

// Control for the case above: no judgement holding on a wait is a measured zero.
func TestProdWaitsNoneIsZero(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC), 1)
	rs := prodWaitReadings(nil, day)
	if len(rs) != 1 || rs[0].Value == nil || *rs[0].Value != 0 {
		t.Fatalf("got %+v", rs)
	}
}
