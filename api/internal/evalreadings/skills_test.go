package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// 2026-12-04, UI pilot: skill calls had no record; the heartbeat names the skill and platform-api counts it.
// The reading is calls per skill and vendor over the closed window.
func TestSkillCallReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	var asked []string
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		asked = append(asked, expr)
		return []Sample{
			{Labels: map[string]string{"skill": "progress-blocks", "vendor": "claude"}, Value: 3},
			{Labels: map[string]string{"skill": "phase-execution", "vendor": "codex"}, Value: 0.2},
		}, nil
	}
	rs := skillCallReadings(context.Background(), prom, w)
	if len(rs) != 1 || rs[0].Labels["skill"] != "progress-blocks" || rs[0].Value == nil || *rs[0].Value != 3 {
		t.Fatalf("one skill run three times; a rounded 0 is not listed: %+v", rs)
	}
	if !strings.Contains(asked[0], "@ "+itoa(w.To.Unix())) || !strings.Contains(asked[0], `namespace="bifrost-platform-prod"`) {
		t.Fatalf("query: %s", asked[0])
	}
}

// Origin: 2026-12-05, 11-station's ask m_01M949KVC12MW4V4FR7PDE7NM8: skill_calls
// read "not exported yet" for 12-02..12-04 while PROD Prometheus held a
// dataviz series at 1. increase() dropped the series' birth value and
// absent() at the end instant missed a series whose pod was gone by then.
// The query counts a series born in the window from 0 and judges export over
// the whole window.
func TestSkillCallQueryCountsBirthAndWholeWindow(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	var asked []string
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		asked = append(asked, expr)
		return nil, nil
	}
	skillCallReadings(context.Background(), prom, w)
	if len(asked) != 2 {
		t.Fatalf("asked %v", asked)
	}
	if strings.Contains(asked[0], "increase(") || !strings.Contains(asked[0], "last_over_time(") ||
		!strings.Contains(asked[0], "@ "+itoa(w.From.Unix())+" or ") || !strings.Contains(asked[0], "* 0") {
		t.Fatalf("a series born in the window counts from 0: %s", asked[0])
	}
	if !strings.HasPrefix(asked[1], "absent_over_time(") {
		t.Fatalf("export is judged over the window: %s", asked[1])
	}
}

// Not exported yet is unmeasured; exported with no call is a measured 0 (阳性对照 of the not-exported case).
func TestSkillCallReadingsNotExportedVersusNone(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	notExported := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.HasPrefix(expr, "absent_over_time(") {
			return []Sample{{Value: 1}}, nil
		}
		return nil, nil
	}
	if rs := skillCallReadings(context.Background(), notExported, w); rs[0].Value != nil || !strings.Contains(rs[0].Note, "not exported yet") {
		t.Fatalf("not exported must be unmeasured: %+v", rs[0])
	}
	none := func(context.Context, string) ([]Sample, error) { return nil, nil }
	if rs := skillCallReadings(context.Background(), none, w); rs[0].Value == nil || *rs[0].Value != 0 || rs[0].Status != StatusOK {
		t.Fatalf("exported with no call is a measured 0: %+v", rs[0])
	}
}
