package evalreadings

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: R0E s7 could not be read on 2026-12-02: the ui stable pin's moves
// and blocks were only in the controller's log, so whether a console red in a
// week came from ui moving had no system number. Events are placed by their
// own time; a move without head_seen_at counts but gives no lag.
func TestUIStableReadings(t *testing.T) {
	week := ClosedWindow(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), 7)
	var moved, blocked []eventlog.Row
	move := func(seen, at time.Time) {
		b := map[string]any{"moved_at": ts(at)}
		if !seen.IsZero() {
			b["head_seen_at"] = ts(seen)
		}
		moved = append(moved, row(uiStableMoved, at, b))
	}
	for i := 0; i < 5; i++ { // lags 60, 120, 180, 240, 300 seconds
		at := week.From.Add(time.Duration(i+1) * time.Hour)
		move(at.Add(-time.Duration(i+1)*time.Minute), at)
	}
	move(time.Time{}, week.From.Add(10*time.Hour))               // no head_seen_at: counted, no lag
	move(week.From.Add(-2*time.Hour), week.From.Add(-time.Hour)) // before the window
	blocked = append(blocked, row(uiStableBlocked, week.From, map[string]any{"blocked_at": ts(week.From.Add(2 * time.Hour))}))
	blocked = append(blocked, row(uiStableBlocked, week.From, map[string]any{"blocked_at": ts(week.To)})) // the window is [From, To)
	src := func(m, b []eventlog.Row) ledgerSource {
		return ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			switch typ {
			case uiStableMoved:
				return m, nil
			case uiStableBlocked:
				return b, nil
			}
			t.Fatalf("read %s", typ)
			return nil, nil
		}}
	}
	get := func(rs []Reading) map[string]Reading {
		out := map[string]Reading{}
		for _, r := range rs {
			out[r.Name] = r
		}
		return out
	}
	rs, err := src(moved, blocked).uiStableReadings(week)
	if err != nil {
		t.Fatal(err)
	}
	got := get(rs)
	if r := got["ui_stable_moves"]; r.Status != StatusOK || *r.Value != 6 || r.Definition.Version != UIStableDefinitionVersion {
		t.Errorf("moves: %+v", r)
	}
	if r := got["ui_stable_blocks"]; r.Status != StatusOK || *r.Value != 1 {
		t.Errorf("blocks: %+v", r)
	}
	if r := got["ui_stable_lag_p50_seconds"]; r.Status != StatusOK || *r.Value != 180 || r.Samples != 5 {
		t.Errorf("lag: %+v", r)
	}

	// Four lags are under the floor: too_few, no value.
	rs, _ = src(moved[1:], blocked).uiStableReadings(week)
	if r := get(rs)["ui_stable_lag_p50_seconds"]; r.Status != StatusTooFew || r.Value != nil || r.Samples != 4 {
		t.Errorf("four lags: %+v", r)
	}

	// Nothing ever written: every reading unmeasured, not 0.
	rs, _ = src(nil, nil).uiStableReadings(week)
	for _, r := range rs {
		if r.Status != StatusUnmeasured || r.Value != nil {
			t.Errorf("no records: %+v", r)
		}
	}

	// Control: records exist but none in this window: a measured 0 for the
	// counts, the lag unmeasured.
	later := ClosedWindow(time.Date(2026, 12, 30, 12, 0, 0, 0, time.UTC), 7)
	got = get(must(t)(src(moved, blocked).uiStableReadings(later)))
	if r := got["ui_stable_moves"]; r.Status != StatusOK || *r.Value != 0 {
		t.Errorf("an empty window after the records began: %+v", r)
	}
	if r := got["ui_stable_blocks"]; r.Status != StatusOK || *r.Value != 0 {
		t.Errorf("an empty window after the records began: %+v", r)
	}
	if r := got["ui_stable_lag_p50_seconds"]; r.Status != StatusUnmeasured {
		t.Errorf("no move, no lag: %+v", r)
	}
}

func must(t *testing.T) func([]Reading, error) []Reading {
	return func(rs []Reading, err error) []Reading {
		t.Helper()
		if err != nil {
			t.Fatal(err)
		}
		return rs
	}
}
