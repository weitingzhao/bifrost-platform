package effect

import (
	"context"
	"encoding/json"
	"strings"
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

// LANE-FDNENGINE (2026-12-03): the UI engine words value, before and the
// counted items' when from the facts and matched all 72 on PROD, so a row
// serves no value or before and an item with n no when.
func TestEffectRowsServeFactsNotSentences(t *testing.T) {
	row := effectRow{Key: "wakes", Facts: map[string]float64{"delivered": 3}, BeforeKind: "previous", BeforeFacts: map[string]float64{"delivered": 2},
		Items: []effectItem{{What: "seat", N: num(3)}, {What: "reader", When: "moved"}}}
	b, err := json.Marshal(row)
	if err != nil {
		t.Fatal(err)
	}
	s := string(b)
	if strings.Contains(s, `"value"`) || strings.Contains(s, `"before"`) || strings.Count(s, `"when"`) != 1 {
		t.Fatalf("served a sentence: %s", s)
	}
}
