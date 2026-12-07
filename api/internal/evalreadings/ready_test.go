package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// I39 (10-cockpit, 2026-12-06): the merge flow's remaining readings.
func TestReadyReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	land := func(uid, repo string, created time.Time, done *time.Time, outcome string) eventlog.Row {
		b := map[string]any{"uid": uid, "pipeline": "bifrost-land", "repo": repo, "created_at": ts(created)}
		if done != nil {
			b["completed_at"] = ts(*done)
		}
		if outcome != "" {
			b["outcome"] = outcome
		}
		return row("pipeline_seen", created, b)
	}
	at := func(d time.Duration) *time.Time { x := day.From.Add(d); return &x }
	end := day.To
	rows := []eventlog.Row{
		land("a", "bifrost-platform", day.From.Add(time.Hour), at(time.Hour+10*time.Minute), "landed"),
		land("b", "bifrost-platform", day.From.Add(2*time.Hour), at(2*time.Hour+30*time.Minute), "landed"),
		land("c", "bifrost-trade-infra", day.From.Add(3*time.Hour), at(3*time.Hour+20*time.Minute), "landed"),
		// Refused: not a landing, not waiting.
		land("d", "bifrost-platform", day.From.Add(4*time.Hour), at(4*time.Hour+5*time.Minute), "refused"),
		// Waiting at the window's end: one never finished, one finished after it.
		land("e", "bifrost-platform", end.Add(-15*time.Minute), nil, ""),
		land("f", "bifrost-trade-infra", end.Add(-5*time.Minute), func() *time.Time { x := end.Add(time.Minute); return &x }(), "landed"),
		// A run whose end was never recorded, two days old: not a queue.
		land("g", "bifrost-platform", end.Add(-48*time.Hour), nil, ""),
		// Created after the window: not counted.
		land("h", "bifrost-platform", end.Add(time.Minute), nil, ""),
	}
	// Ten landings of one repo, each a minute: enough samples for a median.
	for i := 0; i < 10; i++ {
		start := day.From.Add(time.Duration(5+i) * time.Hour)
		rows = append(rows, land(string(rune('p'+i)), "x", start, at(time.Duration(5+i)*time.Hour+time.Minute), "landed"))
	}
	got := map[string]Reading{}
	for _, r := range readyReadings(rows, day) {
		got[r.Name+"|"+r.Labels["repo"]] = r
	}
	v := func(k string) float64 {
		r, ok := got[k]
		if !ok || r.Value == nil {
			t.Fatalf("%s: no value (%+v)", k, r)
		}
		return *r.Value
	}
	if n := got["ready_to_main_p50_seconds|all"].Samples; n != 13 {
		t.Errorf("landed in window: %d samples, want 13", n)
	}
	if r := got["ready_to_main_p50_seconds|bifrost-platform"]; r.Samples != 2 || r.Status != StatusTooFew {
		t.Errorf("platform: two landings read too few: %+v", r)
	}
	if x := v("ready_to_main_p50_seconds|x"); x != 60 {
		t.Errorf("x p50 = %v, want 60", x)
	}
	if x := v("ready_queue_length|all"); x != 2 {
		t.Errorf("queue = %v, want 2", x)
	}
	if x := v("ready_queue_oldest_seconds|all"); x != 15*60 {
		t.Errorf("oldest = %v, want 900", x)
	}
	if x := v("ready_queue_length|bifrost-trade-infra"); x != 1 {
		t.Errorf("infra queue = %v, want 1", x)
	}

	// No landing at all: the queue is a measured zero, the lead time too few.
	empty := map[string]Reading{}
	for _, r := range readyReadings(nil, day) {
		empty[r.Name+"|"+r.Labels["repo"]] = r
	}
	if r := empty["ready_queue_length|all"]; r.Value == nil || *r.Value != 0 || r.Status != StatusOK {
		t.Errorf("empty queue: %+v", r)
	}
	if r := empty["ready_to_main_p50_seconds|all"]; r.Value != nil && r.Samples != 0 {
		t.Errorf("empty lead: %+v", r)
	}
}
