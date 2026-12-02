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
	if got, ok, err := pick(list, "bus_outage_minutes", nil); err != nil || !ok || got != 3 {
		t.Fatalf("unlabelled row: %v %v %v", got, ok, err)
	}
	if _, ok, err := pick(list, "ask_open_over_4h", nil); ok || err == nil || !strings.Contains(err.Error(), "unmeasured") {
		t.Fatalf("no value says its status: %v %v", ok, err)
	}
	if _, ok, err := pick(list, "only_labelled", nil); ok || err == nil {
		t.Fatalf("labelled rows only: %v %v", ok, err)
	}
	if _, ok, err := pick(list, "absent", nil); ok || err != nil {
		t.Fatalf("absent name: %v %v", ok, err)
	}
}

// 2026-12-02: the CI line bound ci_success_ratio, a row per pipeline, and
// could not name the row; labels now pick it.
func TestPickTakesTheRowWithTheLabelsNamed(t *testing.T) {
	v := func(f float64) *float64 { return &f }
	list := []Reading{
		{Name: "ci_success_ratio", Labels: map[string]string{"pipeline": "ci-full"}, Value: v(0.97)},
		{Name: "ci_success_ratio", Labels: map[string]string{"pipeline": "land"}, Value: v(0.9)},
	}
	if got, ok, err := pick(list, "ci_success_ratio", map[string]string{"pipeline": "land"}); err != nil || !ok || got != 0.9 {
		t.Fatalf("named row: %v %v %v", got, ok, err)
	}
	if _, ok, err := pick(list, "ci_success_ratio", map[string]string{"pipeline": "nope"}); ok || err == nil || !strings.Contains(err.Error(), "none with the labels") {
		t.Fatalf("no such row: %v %v", ok, err)
	}
}
