package evalreadings

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"
)

// Origin: the CI page's task (2026-12-09): a row says the target its ledger
// standard sets and whether it is met.
func TestWithGoals(t *testing.T) {
	t.Parallel()
	v := func(f float64) *float64 { return &f }
	day, week := Window{Days: 1}, Window{Days: 7}
	list := withGoals([]Reading{
		{Name: "ratio", Labels: map[string]string{"pipeline": "a", "n": "4"}, Value: v(0.96), Unit: "ratio", Window: week},
		{Name: "ratio", Labels: map[string]string{"pipeline": "b"}, Value: v(0.5), Unit: "ratio", Window: week},
		{Name: "p50", Value: v(90), Unit: "seconds", Window: week},
		{Name: "unread", Unit: "seconds", Window: week},
		{Name: "n", Value: v(9), Unit: "count", Window: week},
		{Name: "n", Value: v(2), Unit: "count", Window: day},
		{Name: "zero", Value: v(1), Unit: "count", Window: week},
		{Name: "split", Value: v(1), Unit: "ratio", Window: week},
	}, []Target{
		{Standard: "x/S1", Name: "ratio", Labels: map[string]string{"pipeline": "a"}, Target: 0.95, Better: "higher"},
		{Standard: "x/S2", Name: "ratio", Target: 0.1},
		{Standard: "x/S3", Name: "p50", Target: 60},
		{Standard: "x/S4", Name: "unread", Target: 60},
		{Standard: "x/S5", Name: "n", Target: 3},
		{Standard: "x/S6", Name: "zero"},
		{Standard: "x/S7", Name: "split", Target: 1},
		{Standard: "x/S8", Name: "split", Target: 2},
	})
	var got []string
	for _, r := range list {
		b, err := json.Marshal(r.Goal)
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, string(b))
	}
	want := []string{
		`{"standard":"x/S1","target":0.95,"better":"higher","met":true}`,
		`null`, // another pipeline, and S2 names no labels
		`{"standard":"x/S3","target":60,"better":"lower","met":false}`,
		`{"standard":"x/S4","target":60,"better":"lower","met":null}`,
		`null`, // a day's count says nothing of a week's
		`{"standard":"x/S5","target":3,"better":"lower","met":true}`,
		`{"standard":"x/S6","target":0,"better":"lower","met":false}`,
		`null`, // two standards, two targets
	}
	if g, w := strings.Join(got, "\n"), strings.Join(want, "\n"); g != w {
		t.Errorf("got\n%s\nwant\n%s", g, w)
	}

	// The fields sit on the row itself, and a row with no target has none.
	for i, has := range []bool{0: true, 1: false} {
		b, err := json.Marshal(Compared{Reading: list[i]})
		if err != nil {
			t.Fatal(err)
		}
		if strings.Contains(string(b), `"target":`) != has || strings.Contains(string(b), `"met":`) != has {
			t.Errorf("row %d: %s", i, b)
		}
	}

	prev := list[0]
	prev.Value, prev.Goal = v(0.9), nil
	prevList := withGoals([]Reading{prev}, []Target{{Standard: "x/S1", Name: "ratio", Labels: map[string]string{"pipeline": "a"}, Target: 0.95, Better: "higher"}})
	if c := Compare(list[:1], prevList); c[0].PrevMet == nil || *c[0].PrevMet {
		t.Errorf("the window before missed the target: %+v", c[0].PrevMet)
	}
}

// Origin: as above; a read that fails keeps the last targets and never fails
// the readout.
func TestKeptTargets(t *testing.T) {
	t.Parallel()
	at := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	reads, fail := 0, false
	get := keptTargets(func(context.Context) ([]Target, error) {
		reads++
		if fail {
			return nil, errors.New("no ledger")
		}
		return []Target{{Name: "a"}}, nil
	}, func() time.Time { return at })
	ctx := context.Background()
	get(ctx)
	if got := get(ctx); reads != 1 || len(got) != 1 {
		t.Errorf("%d reads, %v", reads, got)
	}
	at, fail = at.Add(2*targetsTTL), true
	if got := get(ctx); reads != 2 || len(got) != 1 {
		t.Errorf("%d reads, %v", reads, got)
	}
	if got := keptTargets(nil, time.Now)(ctx); got != nil {
		t.Errorf("no reader: %v", got)
	}
}
