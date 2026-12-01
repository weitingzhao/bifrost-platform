package headrelease

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

func rule(pipeline, prefix, lane, env string, deploys bool) releases.Rule {
	r := releases.Rule{Lane: lane, Env: env, Deploys: deploys}
	r.Match.Pipeline, r.Match.NamePrefix = pipeline, prefix
	return r
}

func record(run, pipeline, lane, env string, deploys bool, done time.Time, repos map[string]string) releases.Record {
	r := releases.Record{Run: run, Pipeline: pipeline, Lane: lane, Env: env, Deploys: deploys,
		StartedAt: done.Add(-10 * time.Minute), CompletedAt: done, Repos: map[string]releases.RepoBuild{}}
	for name, sha := range repos {
		r.Repos[name] = releases.RepoBuild{SHA: sha}
	}
	return r
}

// recordedWorld is the release records as release-rules.yaml shapes them:
// Trade and the platform deploy by their records; research's records are
// image builds that a pin and a GitOps sync deploy.
func recordedWorld(at time.Time) *Recorded {
	rules := []releases.Rule{
		rule("", "bifrost-deliver-prod-pinned-", "trade", "prod", true),
		rule("bifrost-deliver-prod", "", "trade", "prod", true),
		rule("bifrost-deliver-stg", "", "trade", "stg", true),
		rule("bifrost-build-frontend-stg", "", "trade", "stg-frontend-build", false),
		rule("bifrost-deliver-platform", "", "platform", "stg", true),
		rule("bifrost-deliver-platform-prod", "", "platform", "prod", true),
		rule("bifrost-deliver-research", "", "research", "image", false),
		rule("bifrost-build-research-dagster", "", "research", "dagster-image", false),
	}
	trade := func(api string) map[string]string {
		return map[string]string{"bifrost-trade-api": api, "bifrost-trade-core": "k", "bifrost-ui": "u"}
	}
	records := []releases.Record{
		record("bifrost-deliver-platform-prod-2", "bifrost-deliver-platform-prod", "platform", "prod", true, at.Add(-1*time.Hour), map[string]string{"bifrost-platform": "p2"}),
		record("bifrost-deliver-stg-3", "bifrost-deliver-stg", "trade", "stg", true, at.Add(-2*time.Hour), trade("d")),
		record("bifrost-build-frontend-stg-9", "bifrost-build-frontend-stg", "trade", "stg-frontend-build", false, at.Add(-2*time.Hour), trade("z")),
		record("bifrost-deliver-prod-pinned-x", "bifrost-deliver-prod-pinned-x", "trade", "prod", true, at.Add(-3*time.Hour), trade("a")),
		record("bifrost-deliver-stg-2", "bifrost-deliver-stg", "trade", "stg", true, at.Add(-4*time.Hour), trade("c")),
		record("bifrost-deliver-stg-1", "bifrost-deliver-stg", "trade", "stg", true, at.Add(-5*time.Hour), trade("a")),
		record("bifrost-build-research-dagster-1", "bifrost-build-research-dagster", "research", "dagster-image", false, at.Add(-6*time.Hour), map[string]string{"bifrost-research": "r2"}),
		record("bifrost-deliver-platform-1", "bifrost-deliver-platform", "platform", "stg", true, at.Add(-8*time.Hour), map[string]string{"bifrost-platform": "p1", "bifrost-ui": "u"}),
	}
	return &Recorded{Rules: rules, Records: func(context.Context) ([]releases.Record, error) { return records, nil }}
}

// Trade is read from the release records, not from deliverables.yaml: every
// deploying lane and environment by its newest deploying record. A row of
// deliverables.yaml whose pipeline a deploying rule covers is read from the
// records too; when the records are not read it falls back to its runs.
// Research's records say nothing of what runs: it is listed, unknown, with
// the reason.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestRunningOfReadsTheReleaseRecords(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	rec := recordedWorld(at)
	w := newWorld()
	w.runs["bifrost-deliver-platform"] = []Run{{Name: "s9", Params: map[string]string{"revision": "p9"}, Status: RunSucceeded}}
	src := Sources{World: w, Table: Table{Deliverables: []Deliverable{platform, prodRow}}, Records: rec}
	now := func() time.Time { return at }
	got := RunningOf(context.Background(), src, "", now)
	by := map[string]Running{}
	var names []string
	for _, r := range got {
		by[r.Deliverable] = r
		names = append(names, r.Deliverable)
	}
	if strings.Join(names, ",") != "platform-prod,platform-stg,research,trade-prod,trade-stg" {
		t.Fatalf("%v", names)
	}
	if s := by["trade-stg"]; s.Source != SourceRecords || s.Run != "bifrost-deliver-stg-3" || s.Commits["bifrost-trade-api"] != "d" ||
		s.Pipeline != "bifrost-deliver-stg" || !s.Since.Equal(at.Add(-2*time.Hour)) || s.Reason != "" {
		t.Errorf("trade stg %+v", s)
	}
	if p := by["trade-prod"]; p.Run != "bifrost-deliver-prod-pinned-x" || p.Commits["bifrost-trade-api"] != "a" || p.Pipeline != "bifrost-deliver-prod" {
		t.Errorf("trade prod %+v", p)
	}
	// The platform's STG is the record, not the run s9 its row would read.
	if s := by["platform-stg"]; s.Source != SourceRecords || s.Run != "bifrost-deliver-platform-1" || s.Commits["bifrost-platform"] != "p1" {
		t.Errorf("platform stg %+v", s)
	}
	if r := by["research"]; r.Environment != "" || r.Run != "" || len(r.Commits) != 0 || !strings.Contains(r.Reason, "image builds") {
		t.Errorf("research %+v", r)
	}
	if got = RunningOf(context.Background(), src, "bifrost-trade-api", now); len(got) != 2 || got[0].Deliverable != "trade-prod" || got[1].Deliverable != "trade-stg" {
		t.Errorf("filtered by trade-api %+v", got)
	}
	if got = RunningOf(context.Background(), src, "bifrost-research", now); len(got) != 1 || got[0].Deliverable != "research" {
		t.Errorf("filtered by research %+v", got)
	}
	// Records not read: the platform's rows fall back to their runs; the
	// environments only the records know say why they are unknown.
	rec.Records = func(context.Context) ([]releases.Record, error) { return nil, errors.New("table unreachable") }
	got = RunningOf(context.Background(), src, "", now)
	by, names = map[string]Running{}, nil
	for _, r := range got {
		by[r.Deliverable] = r
		names = append(names, r.Deliverable)
	}
	// Each environment once: the platform's rows answer from their runs and
	// their record environments are not listed beside them.
	if strings.Join(names, ",") != "platform-prod,platform-stg,research,trade-prod,trade-stg" {
		t.Errorf("records unread: %v", names)
	}
	if s := by["platform-stg"]; s.Source != SourceRuns || s.Run != "s9" {
		t.Errorf("platform stg on runs %+v", s)
	}
	for _, name := range []string{"trade-stg", "research"} {
		if s := by[name]; s.Run != "" || !strings.Contains(s.Reason, "table unreachable") {
			t.Errorf("%s unread %+v", name, s)
		}
	}
	// Asked for the platform, the environments whose holdings were not read
	// are left out while one that was read holds it.
	if got = RunningOf(context.Background(), src, "bifrost-platform", now); len(got) != 2 || got[0].Source != SourceRuns {
		t.Errorf("platform with records unread %+v", got)
	}
	// Asked for Trade, which no environment read holds, the ones not read
	// are listed with why.
	if got = RunningOf(context.Background(), src, "bifrost-trade-api", now); len(got) != 3 || got[0].Deliverable != "research" || got[2].Reason == "" {
		t.Errorf("trade with records unread %+v", got)
	}
}

// A Trade commit's STG and PROD are answered from the records: what runs,
// the record that brought it with its times, a delivery of it under way.
// Research's commit has one placement, its environment not known, with the
// reason.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestReachOfTradeFromTheRecords(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	rec := recordedWorld(at)
	w := newWorld()
	w.heads["bifrost-trade-api"], w.heads["bifrost-research"], w.heads["bifrost-platform"] = "e", "r9", "p9"
	w.runs["bifrost-deliver-prod"] = []Run{{Name: "bifrost-deliver-prod-7", Params: map[string]string{"apiRef": "c"}, Status: RunRunning}}
	src := Sources{World: w, Table: Table{Deliverables: []Deliverable{platform, prodRow}}, Records: rec}
	o := &ordered{}
	r := ReachOf(context.Background(), src, "bifrost-trade-api", "b", o.within)
	if !r.MainRead || !r.OnMain || len(r.Placements) != 2 {
		t.Fatalf("%+v", r)
	}
	prod, stg := r.Placements[0], r.Placements[1]
	// STG runs d (stg-3); stg-2 (c) has b, stg-1 (a) does not: stg-2 brought it.
	if stg.Deliverable != "trade-stg" || stg.Prod || stg.Unplaced || !stg.Has || stg.Running != "d" || stg.Brought != "bifrost-deliver-stg-2" ||
		!stg.BroughtStarted.Equal(at.Add(-4*time.Hour-10*time.Minute)) || !stg.BroughtCompleted.Equal(at.Add(-4*time.Hour)) {
		t.Errorf("stg %+v", stg)
	}
	if prod.Deliverable != "trade-prod" || !prod.Prod || prod.Has || prod.Running != "a" || prod.Underway != "" || prod.Reason != "" {
		t.Errorf("prod %+v", prod)
	}
	// A delivery naming exactly the commit, under any parameter, is under way.
	if r = ReachOf(context.Background(), src, "bifrost-trade-api", "c", o.within); r.Placements[0].Underway != "bifrost-deliver-prod-7" {
		t.Errorf("prod of c %+v", r.Placements[0])
	}
	r = ReachOf(context.Background(), src, "bifrost-research", "r1", o.within)
	if len(r.Placements) != 1 {
		t.Fatalf("research %+v", r)
	}
	if p := r.Placements[0]; p.Deliverable != "research" || !p.Unplaced || p.Has || p.Running != "" || !strings.Contains(p.Reason, "image builds") {
		t.Errorf("research %+v", p)
	}
	// The platform's commit reads its own two environments only.
	if r = ReachOf(context.Background(), src, "bifrost-platform", "p1", o.within); len(r.Placements) != 2 || r.Placements[1].Deliverable != "platform-stg" || !r.Placements[1].Has {
		t.Errorf("platform %+v", r.Placements)
	}
}
