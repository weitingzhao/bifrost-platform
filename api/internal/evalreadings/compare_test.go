package evalreadings

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// Origin: 2026-12-01, LAW-8 六 asks that progress be pushed and set against
// the time before; the readout answered one window only. A reading is paired
// with the same name and labels; a version change is not compared; a row the
// earlier window lacks is absent there.
func TestCompare(t *testing.T) {
	v := func(x float64) *float64 { return &x }
	r := func(name, ver string, val *float64, labels map[string]string) Reading {
		return Reading{Name: name, Labels: labels, Value: val, Status: StatusOK, Definition: Definition{Version: ver}}
	}
	cur := []Reading{
		r("ci_failures", "1", v(5), map[string]string{"pipeline": "p", "failed_task": "test-api"}),
		r("ci_failures", "1", v(2), map[string]string{"pipeline": "p", "failed_task": "check"}),
		r("guard_blocks", "2", v(63), nil),
		r("checkup_coverage", "1", v(0.5), nil),
		r("land_run_p50_seconds", "1", nil, nil),
	}
	prev := []Reading{
		r("ci_failures", "1", v(8), map[string]string{"failed_task": "test-api", "pipeline": "p"}),
		r("guard_blocks", "1", v(46), nil),
		r("checkup_coverage", "1", v(0.333), nil),
		r("land_run_p50_seconds", "1", v(120), nil),
	}
	got := map[string]Compared{}
	for _, c := range Compare(cur, prev) {
		got[readingKey(c.Reading)] = c
	}
	if c := got["ci_failures|failed_task=test-api|pipeline=p"]; c.Prev == nil || *c.Prev != 8 || c.Delta == nil || *c.Delta != -3 {
		t.Errorf("labels in another order still pair: %+v", c)
	}
	if c := got["ci_failures|failed_task=check|pipeline=p"]; c.PrevStatus != "absent" || c.Delta != nil {
		t.Errorf("a row the window before lacks is absent: %+v", c)
	}
	if c := got["guard_blocks"]; c.Delta != nil || c.PrevNote == "" {
		t.Errorf("another definition version is not compared: %+v", c)
	}
	if c := got["checkup_coverage"]; c.Delta == nil || *c.Delta != 0.167 {
		t.Errorf("delta rounds to 3 places: %+v", c)
	}
	if c := got["land_run_p50_seconds"]; c.Delta != nil || c.Prev == nil {
		t.Errorf("no value now, no delta: %+v", c)
	}
}

// Origin: 2026-12-01, compare=1 answers the window before beside the window.
func TestHandlerCompare(t *testing.T) {
	h := Handler(nil, nil, nil, nil, func() time.Time { return time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC) })
	rec := httptest.NewRecorder()
	h(rec, httptest.NewRequest(http.MethodGet, "/?days=1&compare=1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Window   Window     `json:"window"`
		Previous Window     `json:"previous_window"`
		Readings []Compared `json:"readings"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if !body.Previous.To.Equal(body.Window.From) || body.Previous.Days != 1 || len(body.Readings) == 0 {
		t.Fatalf("previous window %+v, window %+v, %d readings", body.Previous, body.Window, len(body.Readings))
	}
}
