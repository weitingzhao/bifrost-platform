package briefchecks

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Asked 2026-12-10 (task m_01M9F7A070114YYS5KY566QTTF): whether each widget
// agrees with its source is checked by the hour and read by the page.
func TestAReportIsKeptAndReadBack(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 12, 10, 6, 0, 0, 0, time.UTC)
	h := Handlers{Dir: dir, Now: func() time.Time { return now }}
	put := func(body string) int {
		w := httptest.NewRecorder()
		h.Put(w, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(body)))
		return w.Code
	}
	get := func() Report {
		w := httptest.NewRecorder()
		h.Get(w, httptest.NewRequest(http.MethodGet, "/", nil))
		var r Report
		if w.Code != http.StatusOK || json.Unmarshal(w.Body.Bytes(), &r) != nil {
			t.Fatalf("read: %d %s", w.Code, w.Body)
		}
		return r
	}
	if r := get(); r.Widgets == nil || len(r.Widgets) != 0 || !r.CheckedAt.IsZero() {
		t.Fatalf("before the first report: %+v", r)
	}
	good := `{"checked_at":"2026-12-10T05:59:00Z","widgets":[{"id":"ci-now","agrees":true,"say":"2 stopped"},{"id":"owed-list","agrees":false,"say":"216 here, 217 at its source"},{"id":"owner-said","agrees":null,"say":"not read"}]}`
	if c := put(good); c != http.StatusOK {
		t.Fatalf("a whole report: %d", c)
	}
	r := get()
	if len(r.Widgets) != 3 || !*r.Widgets[0].Agrees || *r.Widgets[1].Agrees || r.Widgets[2].Agrees != nil || r.CheckedAt.Minute() != 59 {
		t.Fatalf("read back: %+v", r)
	}
	// Of two runs that cross, the newer one stays.
	if c := put(strings.Replace(good, "05:59", "04:59", 1)); c != http.StatusConflict {
		t.Errorf("an older report: %d, want 409", c)
	}
	for why, body := range map[string]string{
		"no time":         `{"widgets":[{"id":"a","agrees":true,"say":""}]}`,
		"in the future":   `{"checked_at":"2026-12-10T07:00:00Z","widgets":[{"id":"a","agrees":true,"say":""}]}`,
		"no widget":       `{"checked_at":"2026-12-10T05:59:30Z","widgets":[]}`,
		"no id":           `{"checked_at":"2026-12-10T05:59:30Z","widgets":[{"id":"A B","agrees":true,"say":""}]}`,
		"answered twice":  `{"checked_at":"2026-12-10T05:59:30Z","widgets":[{"id":"a","agrees":true,"say":""},{"id":"a","agrees":true,"say":""}]}`,
		"a field unknown": `{"checked_at":"2026-12-10T05:59:30Z","widgets":[{"id":"a","agrees":true,"say":"","x":1}]}`,
	} {
		if c := put(body); c != http.StatusBadRequest {
			t.Errorf("%s: %d, want 400", why, c)
		}
	}
	if len(get().Widgets) != 3 {
		t.Error("a refused report took the kept one's place")
	}
	t.Setenv("PLATFORM_DATA_DIR", "")
	w := httptest.NewRecorder()
	Handlers{Now: h.Now}.Put(w, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(good)))
	if w.Code != http.StatusServiceUnavailable {
		t.Errorf("no data directory: %d, want 503", w.Code)
	}
}

// Before this, 25 of Health's 26 widgets kept no earlier value and the page
// could not say whether it got better (sdk-widget-shell/I47).
func TestTheShareOfEachDayIsKept(t *testing.T) {
	dir, now := t.TempDir(), time.Date(2026, 12, 11, 18, 0, 0, 0, time.UTC)
	h := Handlers{Dir: dir, Now: func() time.Time { return now }}
	put := func(at time.Time, widgets string) {
		t.Helper()
		now = at
		w := httptest.NewRecorder()
		h.Put(w, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"checked_at":"`+at.Format(time.RFC3339)+`","widgets":[`+widgets+`],"days":[{"date":"2020-01-01","shares":{"x":[1,1]}}]}`)))
		if w.Code != http.StatusOK {
			t.Fatalf("%d %s", w.Code, w.Body)
		}
	}
	days := func() []Day {
		w := httptest.NewRecorder()
		h.Get(w, httptest.NewRequest(http.MethodGet, "/", nil))
		var r Report
		if err := json.Unmarshal(w.Body.Bytes(), &r); err != nil {
			t.Fatal(err)
		}
		return r.Days
	}
	row := func(id, share string) string { return `{"id":"` + id + `","agrees":true,"say":""` + share + `}` }
	// 23:00 and 23:30 of one Chicago day, then 00:30 of the next: one UTC day.
	at := time.Date(2026, 12, 11, 5, 0, 0, 0, time.UTC)
	put(at, row("a", `,"good":1,"of":4`)+","+row("b", `,"good":2,"of":4`))
	put(at.Add(30*time.Minute), row("a", `,"good":3,"of":4`)+","+row("b", ""))
	put(at.Add(90*time.Minute), row("a", `,"good":4,"of":4`))
	d := days()
	if len(d) != 2 || d[0].Date != "2026-12-10" || d[1].Date != "2026-12-11" {
		t.Fatalf("days: %+v", d)
	}
	if d[0].Shares["a"] != [2]float64{3, 4} || d[0].Shares["b"] != [2]float64{2, 4} || d[1].Shares["a"] != [2]float64{4, 4} {
		t.Errorf("a day keeps the last share each widget showed: %+v", d)
	}
	for i := 1; i <= 20; i++ {
		put(at.Add(time.Duration(i)*24*time.Hour), row("a", `,"good":1,"of":4`))
	}
	if d := days(); len(d) != KeptDays || d[len(d)-1].Date != "2026-12-30" {
		t.Errorf("%d days kept, the last %s; want %d to 2026-12-30", len(d), d[len(d)-1].Date, KeptDays)
	}
	w := httptest.NewRecorder()
	h.Put(w, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{"checked_at":"`+now.Add(time.Minute).Format(time.RFC3339)+`","widgets":[`+row("a", `,"good":1`)+`]}`)))
	if w.Code != http.StatusBadRequest {
		t.Errorf("good with no of: %d, want 400", w.Code)
	}
}
