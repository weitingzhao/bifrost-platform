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
		r("owner_actions", "1", v(44), map[string]string{"approvals_decided": "44"}),
	}
	prev := []Reading{
		r("ci_failures", "1", v(8), map[string]string{"failed_task": "test-api", "pipeline": "p"}),
		r("guard_blocks", "1", v(46), nil),
		r("checkup_coverage", "1", v(0.333), nil),
		r("land_run_p50_seconds", "1", v(120), nil),
		r("owner_actions", "1", v(40), map[string]string{"approvals_decided": "40"}),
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
	// 2026-12-01: a one-row reading whose labels carry the day's breakdown
	// (owner_actions, prod_deploys, guard_blocks) never paired; it pairs by name.
	if c := got["owner_actions|approvals_decided=44"]; c.Delta == nil || *c.Delta != 4 {
		t.Errorf("a one-row reading pairs whatever its labels: %+v", c)
	}
	// 2026-12-09, m_01M9E9ZVMV: the station page compares guard_blocks rule by rule.
	if c := got["owner_actions|approvals_decided=44"]; c.PrevLabels["approvals_decided"] != "40" {
		t.Errorf("the earlier window's breakdown: %+v", c)
	}
	if c := got["ci_failures|failed_task=test-api|pipeline=p"]; c.PrevLabels != nil {
		t.Errorf("the same labels are not said twice: %+v", c)
	}
}

// Origin: 2026-12-01, compare=1 answers the window before beside the window.
func TestHandlerCompare(t *testing.T) {
	h := Handler(nil, nil, Lookups{}, func() time.Time { return time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC) })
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

// Origin: the station's task (2026-12-09): a tool called in the window before
// and not in this one had no row, so the page worked the window before out
// itself. It reads 0 here, where the name is measured the same way.
func TestCompareNamesWhatStopped(t *testing.T) {
	t.Parallel()
	row := func(name, ver, unit, label string, val float64) Reading {
		return Reading{Name: name, Labels: map[string]string{"l": label}, Value: &val, Unit: unit, Status: StatusOK, Definition: Definition{Version: ver}, Window: Window{Days: 1}}
	}
	cur := []Reading{
		row("calls", "2", "count", "a", 5), row("calls", "2", "count", "b", 5),
		row("newer", "2", "count", "a", 5), row("wait", "1", "seconds", "a", 5),
		{Name: "unread", Unit: "count", Status: StatusUnmeasured},
	}
	prev := []Reading{
		row("calls", "2", "count", "a", 3), row("calls", "2", "count", "gone", 4), row("calls", "2", "count", "0.044", 4),
		row("newer", "1", "count", "gone", 4), row("newer", "1", "count", "a", 4), row("wait", "1", "seconds", "gone", 4), row("wait", "1", "seconds", "a", 4),
		row("unread", "1", "count", "gone", 4), row("unread", "1", "count", "a", 4),
	}
	got := Compare(cur, prev)
	if len(got) != len(cur)+1 {
		t.Fatalf("%d rows: %+v", len(got), got)
	}
	c := got[len(cur)]
	if c.Labels["l"] != "gone" || c.Value == nil || *c.Value != 0 || c.Prev == nil || *c.Prev != 4 || *c.Delta != -4 || c.Status != StatusOK {
		t.Errorf("what stopped: %+v", c)
	}
	if *prev[1].Value != 4 {
		t.Error("the earlier window's own row changed")
	}
}

// Origin: 2026-12-09, as TestUnreadCommitsGiveNoValue: wall_blocks rows with no value yet stand under seat unknown
// while a refusal row has one; the seats the window before names have not stopped.
func TestCompareStopsNoRowOfACountStillRead(t *testing.T) {
	one := 1.0
	r := func(seat, status string, v *float64) Reading {
		return Reading{Name: "wall_blocks", Labels: map[string]string{"seat": seat}, Unit: "count", Status: status, Value: v}
	}
	for _, c := range Compare([]Reading{r("unknown", StatusTooFew, nil), r("actor", StatusOK, &one)}, []Reading{r("seat-a", StatusOK, &one), r("actor", StatusOK, &one)}) {
		if c.Labels["seat"] == "seat-a" {
			t.Fatalf("stopped: %+v", c)
		}
	}
}
