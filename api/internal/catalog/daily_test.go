package catalog

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"
)

// 2026-11-24, the map line's completion criteria in the plan (R6:6.9): the
// read routes' daily calls, how long a new commit waits to be on the map and
// the pool's oldest entry were read by hand when asked, so nothing could say
// they held from day to day. Each round keeps today's point; a later round
// of the same day replaces it, a new day adds one. The control: an unchanged
// main head times nothing.
// 2026-11-30, ruling #804: the day's wall counts are kept with the rule
// they were counted by.
func TestDailyPointsKeepReadsWaitsAndTheOldestEntry(t *testing.T) {
	day := time.Date(2026, 11, 24, 10, 0, 0, 0, time.UTC)
	s := &Scanner{Kept: memKept{}, CommitTime: func(_ context.Context, repo, commit string) (time.Time, error) {
		if commit == "bad" {
			return time.Time{}, errors.New("gitea down")
		}
		return day.Add(-7 * time.Minute), nil
	}}
	s.noteSighting(context.Background(), "p", "a", "a", time.Time{}, day)
	s.noteSighting(context.Background(), "p", "", "b", time.Time{}, day)
	s.noteSighting(context.Background(), "p", "a", "bad", time.Time{}, day)
	s.noteSighting(context.Background(), "p", "a", "b", time.Time{}, day)
	repos, _ := json.Marshal([]string{"p", "q"})
	_ = s.kept().Write(keptRepos, repos)
	three, five := 3, 5
	s.keep(t, "p", &three)
	s.keep(t, "q", &five)
	in := StatusInputs{Requests: func(_ context.Context, routes []string, w time.Duration) (map[string]RouteCount, error) {
		if w != 24*time.Hour {
			t.Errorf("window %v", w)
		}
		return map[string]RouteCount{"/api/v1/catalog/status": {Total: 1754.6}}, nil
	}}
	got := s.keepDaily(context.Background(), in, day, &WallsReading{Measured: true, Rule: WallsRule, WallCounts: WallCounts{Total: 94, Anchored: 14, Orphan: 80}, Excluded: 10}, &ClaimsReading{Rule: ClaimsRule, Wide: 7}, &LandingReading{Rule: LandingRule, Measured: true, TotalClauses: 3, Landed: 1},
		[]ClassCheck{{Class: "ui-block", Registered: 52, Live: 51, NotRegistered: []string{"x (a.ts)"}, NotLive: []string{"y", "z"}, Measured: true},
			{Class: "seat", Registered: 46, Live: 16, Naming: []string{"naming: a", "naming: b", "naming: c"}, Measured: true}, {Class: "ui-product", Note: "no scan yet"}}, nil)
	if len(got) != 1 {
		t.Fatalf("%+v", got)
	}
	if got[0].Landing == nil || got[0].Landing.Landed != 1 {
		t.Errorf("the day keeps the clause counts: %+v", got[0].Landing)
	}
	// 2026-12-05, the metrics line's ruling on m_01M93Z68VN: map_check_<class>
	// reads the day's kept counts, so the point keeps every measured check
	// and leaves an unmeasured one out (the control: ui-product).
	// ISSUE-51: the seat check's naming entries are counted too.
	if c := got[0].Checks; len(c) != 2 || c["ui-block"] != (DailyCheck{Registered: 52, Live: 51, NotRegistered: 1, NotLive: 2}) ||
		c["seat"] != (DailyCheck{Registered: 46, Live: 16, Naming: 3}) {
		t.Errorf("the day keeps the measured class checks: %+v", c)
	}
	if got[0].Claims == nil || got[0].Claims.Wide != 7 {
		t.Errorf("the day keeps the claim counts: %+v", got[0].Claims)
	}
	p := got[0]
	if p.Date != "2026-11-24" || p.Reads["/api/v1/catalog/status"] != 1755 || p.Reads["/api/v1/catalog/domain"] != 0 {
		t.Errorf("reads %+v", p)
	}
	if p.Walls == nil || *p.Walls != (DailyWalls{Rule: WallsRule, Total: 94, Anchored: 14, Orphan: 80, Excluded: 10}) {
		t.Errorf("walls of the day %+v", p.Walls)
	}
	if p.MaxOldestDays != 5 || p.OldestDays["p"] != 3 || p.Seen != 1 || p.MaxLagSeconds != 420 || p.RoundSeconds != int64(Every/time.Second) {
		t.Errorf("point %+v", p)
	}
	if again := s.keepDaily(context.Background(), StatusInputs{}, day.Add(time.Hour), nil, nil, nil, nil, nil); len(again) != 1 || again[0].Reads != nil {
		t.Errorf("a later round the same day replaces the point, unread counts are nil: %+v", again)
	}
	if next := s.keepDaily(context.Background(), StatusInputs{}, day.Add(24*time.Hour), nil, nil, nil, nil, nil); len(next) != 2 || next[1].Seen != 0 {
		t.Errorf("a new day adds a point: %+v", next)
	}
}

// keep stores a pool for repo as a scan would, with the oldest entry's age.
func (s *Scanner) keep(t *testing.T, repo string, oldest *int) {
	t.Helper()
	raw, _ := json.Marshal(Pool{Version: Version, Repo: repo, Measured: true, OldestDays: oldest})
	if err := s.kept().Write(keptName(repo), raw); err != nil {
		t.Fatal(err)
	}
}

// A wait counts from the last read that lacked the commit (a commit
// pushed days after it was made read as 86 hours, 11-30); a failed read does
// not shorten it.
func TestAWaitLeavesOutTheTimeBeforeLanding(t *testing.T) {
	now := time.Date(2026, 11, 30, 13, 0, 0, 0, time.UTC)
	for _, c := range []struct {
		read time.Time
		want int64
	}{{now.Add(-10 * time.Minute), 600}, {now.Add(-100 * time.Hour), 86 * 3600}, {time.Time{}, 86 * 3600}} {
		s := &Scanner{Kept: memKept{}, CommitTime: func(context.Context, string, string) (time.Time, error) { return now.Add(-86 * time.Hour), nil }}
		s.noteSighting(context.Background(), "p", "a", "b", c.read, now)
		if p := s.keepDaily(context.Background(), StatusInputs{}, now, nil, nil, nil, nil, &ProgressPoint{}); p[0].MaxLagSeconds != c.want || *progressOf(p)[0].KeptUp != (KeptUp{c.want, 1}) {
			t.Errorf("read %v: %d, want %d", c.read, p[0].MaxLagSeconds, c.want)
		}
	}
}

// m_01M9EXSPT1: after 18:00 in Chicago the page showed tomorrow's date. A
// point a UTC date gave to tomorrow is dropped.
func TestADayIsChicagos(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	_ = s.kept().Write(keptDaily, []byte(`[{"date":"2026-12-09"},{"date":"2026-12-10"}]`))
	evening := time.Date(2026, 12, 10, 2, 0, 0, 0, time.UTC)
	if p := s.keepDaily(context.Background(), StatusInputs{}, evening, nil, nil, nil, nil, nil); len(p) != 1 || p[0].Date != "2026-12-09" || !p[0].At.Equal(evening) {
		t.Errorf("%+v", p)
	}
	if p := s.keepDaily(context.Background(), StatusInputs{}, evening.Add(4*time.Hour), nil, nil, nil, nil, nil); len(p) != 2 || p[1].Date != "2026-12-10" {
		t.Errorf("past midnight: %+v", p)
	}
}
