package evalreadings

import (
	"testing"
	"time"
)

// Origin: 2026-12-01, the audit line's definition of the plan readings
// (spec-line-scorecard-readings-2026-12-01.md): plan_nodes_done read
// unmeasured though plan_node_state_changed had 230 events. One round R6 at a
// window's end: a step done in the window and one done 3 days before it, a
// step active for 10 days (stuck), one active for 2 days and done after the
// window, one dropped, one planned; round R5 with one step done long before.
func TestPlanReadings(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC), 1)
	d := func(days float64) time.Time { return day.To.Add(-time.Duration(days * 24 * float64(time.Hour))) }
	long := d(30)
	steps := []planStep{
		{ID: "R6:6.1-1", Created: long, Changes: []planChange{{"active", d(5)}, {"done", d(0.5)}}},
		{ID: "R6:6.1-2", Created: long, Changes: []planChange{{"done", d(3)}}},
		{ID: "R6:6.1-3", Created: long, Changes: []planChange{{"active", d(10)}}},
		{ID: "R6:6.1-4", Created: long, Changes: []planChange{{"active", d(2)}, {"done", day.To.Add(time.Hour)}}}, // done after the window
		{ID: "R6:6.1-5", Created: long, Changes: []planChange{{"dropped", d(4)}}},
		{ID: "R6:6.1-6", Created: long},
		{ID: "R5:5.1-1", Created: long, Changes: []planChange{{"done", d(20)}}},
	}
	src := ledgerSource{plan: func(to time.Time) ([]planStep, error) {
		if !to.Equal(day.To) {
			t.Fatalf("read to %s", to)
		}
		return steps, nil
	}}
	rs, err := src.planReadings(day)
	if err != nil {
		t.Fatal(err)
	}
	get := func(name string, labels ...string) Reading {
		t.Helper()
		for _, r := range rs {
			ok := r.Name == name
			for i := 0; ok && i < len(labels); i += 2 {
				ok = r.Labels[labels[i]] == labels[i+1]
			}
			if ok {
				return r
			}
		}
		t.Fatalf("no %s %v in %+v", name, labels, rs)
		return Reading{}
	}
	if r := get("plan_nodes_done", "round", "R6"); *r.Value != 1 || r.Definition.Version != PlanDefinitionVersion {
		t.Fatalf("done in window: %+v", r)
	}
	if r := get("plan_nodes_done", "round", "R5"); r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("none done is a measured zero: %+v", r)
	}
	for state, want := range map[string]float64{"total": 6, "planned": 1, "active": 2, "stuck": 1, "done": 2, "dropped": 1, "stopped": 0} {
		if r := get("plan_steps", "round", "R6", "state", state); *r.Value != want {
			t.Fatalf("plan_steps %s: %+v", state, r)
		}
	}
	if r := get("plan_step_stuck_days", "step", "R6:6.1-3"); *r.Value != 10 {
		t.Fatalf("stuck: %+v", r)
	}
	for _, r := range rs {
		if r.Name == "plan_step_stuck_days" && r.Labels["step"] == "R6:6.1-4" {
			t.Fatalf("active 2 days is not stuck: %+v", r)
		}
	}
	if r := get("plan_round_progress", "round", "R6"); *r.Value != 0.4 {
		t.Fatalf("progress 2 of 5: %+v", r)
	}
	// R6: 2 done in the last 7 days, under the floor of 3.
	if r := get("plan_round_eta_days", "round", "R6"); r.Status != StatusUnmeasured {
		t.Fatalf("eta under the floor: %+v", r)
	}
	if r := get("plan_round_eta_days", "round", "R5"); *r.Value != 0 {
		t.Fatalf("nothing left: %+v", r)
	}
	// Positive control for the ETA: 3 done in the last 7 days, 3 left.
	steps = append(steps, planStep{ID: "R6:6.1-7", Created: long, Changes: []planChange{{"done", d(1)}}})
	rs, _ = src.planReadings(day)
	if r := get("plan_round_eta_days", "round", "R6"); r.Status != StatusOK || *r.Value != 7 {
		t.Fatalf("eta 3 left at 3 a week: %+v", r)
	}
	if rs, _ := (ledgerSource{}).planReadings(day); rs[0].Status != StatusUnmeasured {
		t.Fatalf("no reader must be unmeasured: %+v", rs[0])
	}
}
