package evalreadings

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"
)

// Origin: 2026-12-01, a 14-day trend line in the Console needs one value per
// day and a window that ends on a chosen day; the readout gave one sum up to
// yesterday. to sets the last day; series=day answers each named reading once
// per day, oldest first, each with its own one-day window; series without
// name, a to that has not ended, and series with compare are refused.
func TestHandlerToAndSeries(t *testing.T) {
	now := func() time.Time { return time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC) }
	h := Handler(nil, nil, Lookups{}, now)
	get := func(q string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		h(rec, httptest.NewRequest(http.MethodGet, "/?"+q, nil))
		return rec
	}
	var one struct {
		Window Window `json:"window"`
	}
	rec := get("days=3&to=2026-11-27")
	if rec.Code != http.StatusOK {
		t.Fatalf("to: %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &one)
	if got := one.Window.To.In(Zone).Format("2006-01-02"); got != "2026-11-28" || one.Window.Days != 3 {
		t.Fatalf("to=2026-11-27 ends the window at the start of 11-28: %+v", one.Window)
	}
	var series struct {
		Readings []Reading `json:"readings"`
	}
	rec = get("days=3&series=day&name=prod_deploys,ci_run_p50_seconds")
	if rec.Code != http.StatusOK {
		t.Fatalf("series: %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &series)
	var days []string
	for _, r := range series.Readings {
		if r.Name != "prod_deploys" && r.Name != "ci_run_p50_seconds" {
			t.Fatalf("series keeps only the named readings: %s", r.Name)
		}
		if r.Window.Days != 1 {
			t.Fatalf("each point has a one-day window: %+v", r.Window)
		}
		if r.Name == "prod_deploys" {
			days = append(days, r.Window.From.In(Zone).Format("2006-01-02"))
		}
	}
	if len(days) != 3 || days[0] != "2026-11-28" || days[2] != "2026-11-30" {
		t.Fatalf("one point a day, oldest first: %v", days)
	}
	for _, q := range []string{"series=day", "days=3&to=2026-12-01", "series=day&name=prod_deploys&compare=1"} {
		if rec := get(q); rec.Code != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", q, rec.Code)
		}
	}
}

// Origin: 2026-12-04, the Brief's CI queue trend drew nothing: under
// series=day ci_queue_p50_seconds was unmeasured on all seven days, noted
// "Prometheus is not reachable" though Prometheus was up: the series computed
// without it. Now the queue reading is read per day (one query a day, each at
// its own day's end) and the other Prometheus readings in a series say the
// real reason. Positive control: with Series handing no Prom to
// seriesPromDay every point is unmeasured and this fails.
func TestSeriesReadsTheQueuePerDayFromPrometheus(t *testing.T) {
	var mu sync.Mutex
	var asked []string
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		mu.Lock()
		asked = append(asked, expr)
		mu.Unlock()
		var out []Sample
		for i := 0; i < 12; i++ {
			out = append(out, Sample{Labels: map[string]string{"prefix": "ci-platform", "run": fmt.Sprintf("ci-platform-%05d", i)}, Value: 7})
		}
		return out, nil
	}
	h := Handler(nil, func() Prom { return prom }, Lookups{}, time.Now)
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/?days=3&series=day&name=ci_queue_p50_seconds,bus_events", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Readings []Reading `json:"readings"`
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	queue, bus := 0, 0
	for _, r := range body.Readings {
		switch r.Name {
		case "ci_queue_p50_seconds":
			if r.Labels["run_prefix"] == AllPipelines {
				continue
			}
			if r.Status != StatusOK || r.Value == nil || *r.Value != 7 || r.Window.Days != 1 {
				t.Fatalf("a day's queue: %+v", r)
			}
			queue++
		case "bus_events":
			if r.Note != notSeriesNote {
				t.Fatalf("bus_events in a series: %q, want the real reason", r.Note)
			}
			bus++
		}
	}
	if bus != 3 {
		t.Fatalf("bus_events points: %d, want 3", bus)
	}
	if queue != 3 || len(asked) != 3 {
		t.Fatalf("one queue point and one query a day: %d points, %d queries", queue, len(asked))
	}
}
