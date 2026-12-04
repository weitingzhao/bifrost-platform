package evalreadings

import (
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// fakeLedger answers OfType and LatestByKey as the SQL does, over rows, and
// counts the reads.
type fakeLedger struct {
	rows  []eventlog.Row
	reads int
}

func (f *fakeLedger) ofType(typ string, from, to time.Time) ([]eventlog.Row, error) {
	f.reads++
	var out []eventlog.Row
	for _, r := range f.rows {
		if r.Type == typ && !r.At.Before(from) && r.At.Before(to) {
			out = append(out, r)
		}
	}
	return out, nil
}

func (f *fakeLedger) latestByKey(typ, key string, since time.Time) ([]eventlog.Row, error) {
	f.reads++
	latest := map[string]eventlog.Row{}
	for _, r := range f.rows {
		v, ok := r.Body[key]
		if r.Type != typ || r.At.Before(since) || !ok {
			continue
		}
		k := fmt.Sprint(v)
		if cur, ok := latest[k]; !ok || r.ID > cur.ID {
			latest[k] = r
		}
	}
	keys := make([]string, 0, len(latest))
	for k := range latest {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	out := make([]eventlog.Row, 0, len(keys))
	for _, k := range keys {
		out = append(out, latest[k])
	}
	return out, nil
}

// Origin: 2026-12-04, the cockpit line's report (LAW-7 四): series=day over
// 14 days answered 502 on PROD and STG; each day read the ledger again, and
// one readout read approval_seen four times and prod_release_judged twice.
// Every day of a series read through one memo gives the same readings as
// read straight from the ledger, and each type is read once.
func TestLedgerMemoSameReadings(t *testing.T) {
	win := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 14)
	f := &fakeLedger{}
	id := int64(0)
	add := func(typ string, at time.Time, body map[string]any) {
		id++
		r := row(typ, at, body)
		r.ID = id
		f.rows = append(f.rows, r)
	}
	for d := -3; d < 17; d++ {
		at := win.From.Add(time.Duration(d)*24*time.Hour + 5*time.Hour)
		for i := 0; i < 3; i++ {
			start := at.Add(time.Duration(i) * time.Minute)
			res := "Succeeded"
			if (d+i)%4 == 0 {
				res = "Failed"
			}
			add("pipeline_seen", start, map[string]any{"uid": fmt.Sprintf("u%d-%d", d, i), "kind": "ci", "pipeline": "bifrost-ci-platform", "result": res,
				"created_at": ts(start.Add(-10 * time.Second)), "started_at": ts(start), "completed_at": ts(start.Add(time.Duration(60+d) * time.Second))})
		}
		// A run seen again later: the latest fact per uid is the one counted.
		add("pipeline_seen", at.Add(time.Hour), map[string]any{"uid": fmt.Sprintf("u%d-0", d), "kind": "ci", "pipeline": "bifrost-ci-platform", "result": "Succeeded",
			"created_at": ts(at.Add(-10 * time.Second)), "started_at": ts(at), "completed_at": ts(at.Add(90 * time.Second))})
		add("approval_seen", at, map[string]any{"approval": d + 10, "created_at": ts(at), "decided_at": ts(at.Add(time.Duration(30+d) * time.Second)), "decided_by": "owner"})
		add("release.deploy.finished", at.Add(10*time.Minute), map[string]any{"env": "prod", "change": "succeeded", "repo": "bifrost-platform", "sha": fmt.Sprintf("c%d", d)})
		add("git.main.advanced", at.Add(-time.Hour), map[string]any{"repo": "bifrost-platform", "commit": fmt.Sprintf("c%d", d)})
	}
	defer func(v time.Time) { decidedBySince = v }(decidedBySince)
	decidedBySince = win.From.Add(-30 * 24 * time.Hour)

	days := []Window{}
	for d := win.From.In(Zone); d.Before(win.To); d = d.AddDate(0, 0, 1) {
		days = append(days, ClosedWindow(d.AddDate(0, 0, 1), 1))
	}
	render := func(src ledgerSource, w Window) string {
		rs, err := src.readings(w)
		if err != nil {
			t.Fatal(err)
		}
		b, _ := json.Marshal(rs)
		return string(b)
	}
	memo := newLedgerMemo(win)
	shared := ledgerSource{latestByKey: memo.latestByKey(f.latestByKey), ofType: memo.ofType(f.ofType)}
	// The newest day first: a later day must not narrow what the older ones read.
	for i := len(days) - 1; i >= 0; i-- {
		w := days[i]
		raw := render(ledgerSource{latestByKey: f.latestByKey, ofType: f.ofType}, w)
		if got := render(shared, w); got != raw {
			t.Fatalf("day %s: memo readings differ\nmemo %s\nraw  %s", w.From.Format("01-02"), got, raw)
		}
	}
	f.reads = 0
	memo2 := newLedgerMemo(win)
	shared2 := ledgerSource{latestByKey: memo2.latestByKey(f.latestByKey), ofType: memo2.ofType(f.ofType)}
	for _, w := range days {
		render(shared2, w)
	}
	types := len(memo2.of) + len(memo2.latest)
	// Each type once, plus the lane look-back (30 days before a day's end)
	// widening pipeline_seen at most once per day.
	if f.reads > types+len(days) {
		t.Fatalf("%d reads for %d types over %d days", f.reads, types, len(days))
	}
}

// The memo filters what it keeps to the range asked for, and reads again
// only when asked for earlier rows than it holds.
func TestLedgerMemoRanges(t *testing.T) {
	base := time.Date(2026, 12, 1, 0, 0, 0, 0, time.UTC)
	f := &fakeLedger{}
	for i := 0; i < 10; i++ {
		r := row("x", base.Add(time.Duration(i)*time.Hour), map[string]any{"k": i % 3})
		r.ID = int64(i + 1)
		f.rows = append(f.rows, r)
	}
	m := newLedgerMemo(Window{From: base.Add(4 * time.Hour), To: base.Add(6 * time.Hour)})
	of := m.ofType(f.ofType)
	got, _ := of("x", base.Add(5*time.Hour), base.Add(7*time.Hour))
	want, _ := f.ofType("x", base.Add(5*time.Hour), base.Add(7*time.Hour))
	if !reflect.DeepEqual(got, want) || f.reads != 2 {
		t.Fatalf("first read: %v vs %v (%d reads)", got, want, f.reads)
	}
	f.reads = 0
	if got, _ := of("x", base.Add(4*time.Hour), base.Add(5*time.Hour)); len(got) != 1 || f.reads != 0 {
		t.Fatalf("inside the kept range: %v, %d reads", got, f.reads)
	}
	if got, _ := of("x", base, base.Add(2*time.Hour)); len(got) != 2 || f.reads != 1 {
		t.Fatalf("earlier than kept: %v, %d reads", got, f.reads)
	}
	lk := m.latestByKey(f.latestByKey)
	for _, since := range []time.Time{base.Add(8 * time.Hour), base.Add(2 * time.Hour), base.Add(5 * time.Hour), base} {
		got, _ := lk("x", "k", since)
		want, _ := f.latestByKey("x", "k", since)
		sort.Slice(got, func(i, j int) bool { return got[i].ID < got[j].ID })
		sort.Slice(want, func(i, j int) bool { return want[i].ID < want[j].ID })
		if !reflect.DeepEqual(got, want) {
			t.Fatalf("latest since %s: %v, want %v", since.Format("15:04"), got, want)
		}
	}
}

// TestLedgerMemoPlanOnce: a 14-day series on STG ran out of time reading
// the plan tree whole once per day (2026-12-04). Through the memo the tree
// is read once and each day gets what a read up to its end returns.
func TestLedgerMemoPlanOnce(t *testing.T) {
	base := time.Date(2026, 11, 20, 6, 0, 0, 0, time.UTC)
	at := func(h int) time.Time { return base.Add(time.Duration(h) * time.Hour) }
	all := []planStep{
		{ID: "R1:a", Created: at(1), Changes: []planChange{{To: "active", At: at(30)}, {To: "done", At: at(200)}}},
		{ID: "R1:b", Created: at(50), Changes: []planChange{{To: "done", At: at(60)}}},
		{ID: "R2:c", Created: at(300), Changes: []planChange{{To: "active", At: at(301)}}},
	}
	direct := func(to time.Time) []planStep { return stepsBefore(all, to) }
	reads := 0
	win := ClosedWindow(base.AddDate(0, 0, 14).In(Zone), 14)
	m := newLedgerMemo(win)
	plan := m.planSteps(func(to time.Time) ([]planStep, error) { reads++; return direct(to), nil })
	for d := 1; d <= 14; d++ {
		to := base.AddDate(0, 0, d)
		got, err := plan(to)
		if err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(got, direct(to)) {
			t.Fatalf("day %d: got %+v, want %+v", d, got, direct(to))
		}
	}
	if reads != 1 {
		t.Fatalf("plan read %d times, want 1", reads)
	}
	// stepsBefore itself: a step created at the cut is out, a change at the cut is out.
	cut := stepsBefore(all, at(60))
	if len(cut) != 2 || len(cut[0].Changes) != 1 || len(cut[1].Changes) != 0 {
		t.Fatalf("stepsBefore(at 60) = %+v", cut)
	}
}

// TestLedgerMemoTranscriptsOnce: with the plan read fixed, a 14-day series
// on STG ran out of time reading the transcript threads once per day
// (2026-12-04). Through the memo they are read once; a failed read is not
// kept.
func TestLedgerMemoTranscriptsOnce(t *testing.T) {
	m := newLedgerMemo(ClosedWindow(time.Date(2026, 12, 4, 0, 0, 0, 0, Zone), 14))
	reads, fail := 0, true
	tr := m.transcripts(func() (map[string]string, error) {
		reads++
		if fail {
			fail = false
			return nil, fmt.Errorf("deadline")
		}
		return map[string]string{"t1": "thread:a"}, nil
	})
	if _, err := tr(); err == nil {
		t.Fatal("first read should fail")
	}
	for d := 0; d < 14; d++ {
		got, err := tr()
		if err != nil || got["t1"] != "thread:a" {
			t.Fatalf("day %d: %v %v", d, got, err)
		}
	}
	if reads != 2 {
		t.Fatalf("reads = %d, want 2 (one failed, one kept)", reads)
	}
}

// TestStepTimerMarks: a weekly readout on STG took 8 to 12 s with no ledger
// read over 2 s (2026-12-04); the step timer names the slow steps.
func TestStepTimerMarks(t *testing.T) {
	st := newStepTimer(Window{})
	st.last = st.last.Add(-time.Second)
	st.mark("slow")
	st.mark("fast")
	if len(st.steps) != 1 || !strings.HasPrefix(st.steps[0], "slow=") {
		t.Fatalf("steps = %v", st.steps)
	}
}
