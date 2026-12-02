package evalreadings

import (
	"strings"
	"testing"
)

// 2026-12-02: a ledger standard bound to source=evaluation read "no such
// reading" for names the readout listed; the ledger had no evaluation lookup.
func TestPickTakesTheRowWithoutLabels(t *testing.T) {
	v := func(f float64) *float64 { return &f }
	list := []Reading{
		{Name: "bus_outage_minutes", Labels: map[string]string{"bus": "a"}, Value: v(9)},
		{Name: "bus_outage_minutes", Value: v(3)},
		{Name: "ask_open_over_4h", Status: "unmeasured"},
		{Name: "only_labelled", Labels: map[string]string{"x": "1"}, Value: v(1)},
	}
	if got, ok, err := pick(list, "bus_outage_minutes"); err != nil || !ok || got != 3 {
		t.Fatalf("unlabelled row: %v %v %v", got, ok, err)
	}
	if _, ok, err := pick(list, "ask_open_over_4h"); ok || err == nil || !strings.Contains(err.Error(), "unmeasured") {
		t.Fatalf("no value says its status: %v %v", ok, err)
	}
	if _, ok, err := pick(list, "only_labelled"); ok || err == nil {
		t.Fatalf("labelled rows only: %v %v", ok, err)
	}
	if _, ok, err := pick(list, "absent"); ok || err != nil {
		t.Fatalf("absent name: %v %v", ok, err)
	}
}
