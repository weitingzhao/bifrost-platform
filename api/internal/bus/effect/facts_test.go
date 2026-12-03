package effect

import (
	"context"
	"testing"
	"time"
)

// LANE-FDNENGINE: the UI engine words a bus effect row from its facts, not
// from value; these pin the names two rows promise.
func TestEffectRowsCarryFacts(t *testing.T) {
	d := Deps{
		Wakes: func(context.Context, time.Time) (Wakes, error) {
			return Wakes{Delivered: 5, Undeliverable: 1, Acked: 4, AckMedianSecs: 30, BySeat: map[string]int{"seat-a": 5}}, nil
		},
		Promql: func(_ context.Context, q string) (map[string]float64, error) {
			return map[string]float64{"bifrost_bus_relay_published_total": 10, "bifrost_bus_relay_errors_total": 2, "bifrost_bus_relay_drift_total": 1, "": 7}, nil
		},
	}
	w := d.effectWakes(context.Background(), time.Now())
	if w.Facts["delivered"] != 5 || w.Facts["to_duty_seat"] != 1 || w.Facts["acknowledged"] != 4 || w.Facts["ack_median_s"] != 30 {
		t.Fatalf("wakes facts: %+v", w.Facts)
	}
	if len(w.Items) != 1 || w.Items[0].N == nil || *w.Items[0].N != 5 {
		t.Fatalf("wakes items: %+v", w.Items)
	}
	r := d.effectRelay(context.Background(), "stg")[0]
	if r.Facts["relayed"] != 10 || r.Facts["errors"] != 2 || r.Facts["drift"] != 1 || r.Facts["last_cluster_event_s_ago"] != 7 {
		t.Fatalf("relay facts: %+v", r.Facts)
	}
}
