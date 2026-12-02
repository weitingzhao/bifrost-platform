package headrelease

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

// workloadWorld is recordedWorld with research's image builds tagged, the
// workloads running-images.yaml lists for research's PROD and the tags they
// run, and a plugin lane whose rules deploy nothing and that has no
// workloads listed; its build carries the tag a research workload runs,
// which is not research's build. tags is what each workload runs; reads
// counts the reads.
func workloadWorld(at time.Time) (rec *Recorded, tags map[string]string, reads *int) {
	rec = recordedWorld(at)
	base, _ := rec.Records(context.Background())
	tagged := func(r releases.Record, tag string) releases.Record { r.Tag = tag; return r }
	records := append([]releases.Record{
		tagged(record("bifrost-deliver-research-2", "bifrost-deliver-research", "research", "image", false, at.Add(-6*time.Hour), map[string]string{"bifrost-research": "r3"}), "0.206.0"),
		tagged(record("bifrost-deliver-research-1", "bifrost-deliver-research", "research", "image", false, at.Add(-7*time.Hour), map[string]string{"bifrost-research": "r2"}), "0.205.0"),
		tagged(record("bifrost-build-plugin-1", "bifrost-build-plugin", "plugin", "image", false, at.Add(-7*time.Hour), map[string]string{"bifrost-platform-plugin": "g1"}), "0.205.0-dagster"),
	}, base...)
	rec.Rules = append(rec.Rules, rule("bifrost-build-plugin", "", "plugin", "image", false))
	rec.Records = func(context.Context) ([]releases.Record, error) { return records, nil }
	tags = map[string]string{"research/research-api": "0.205.0", "research/research-mcp": "0.205.0", "research/dagster-daemon": "0.205.0-dagster"}
	reads = new(int)
	rec.Workloads = func() ([]releases.WorkloadEnv, error) {
		return []releases.WorkloadEnv{
			{Lane: "research", Env: "prod", Workloads: []releases.Workload{
				{Namespace: "research", Name: "research-api"}, {Namespace: "research", Name: "research-mcp"}, {Namespace: "research", Name: "dagster-daemon"},
			}},
			// An environment a deploying rule covers is read from its records.
			{Lane: "trade", Env: "prod", Workloads: []releases.Workload{{Namespace: "bifrost-prod", Name: "api"}}},
		}, nil
	}
	rec.Tag = func(_ context.Context, namespace, name string) (string, error) {
		*reads++
		tag, ok := tags[namespace+"/"+name]
		if !ok {
			return "", errors.New("not found")
		}
		return tag, nil
	}
	return rec, tags, reads
}

// A lane whose records are image builds is read by the tag its workloads
// run, where running-images.yaml lists them: what runs is what the record
// that built that tag shipped. A lane with no workloads listed stays one
// entry, its environment unknown. Positive control of the unknown research
// entry in TestRunningOfReadsTheReleaseRecords.
//
// 决定 2026-12-01
func TestRunningOfReadsAnImageLaneByItsWorkloads(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	rec, tags, reads := workloadWorld(at)
	src := Sources{World: newWorld(), Table: Table{Deliverables: []Deliverable{platform, prodRow}}, Records: rec}
	now := func() time.Time { return at }
	got := RunningOf(context.Background(), src, "", now)
	by := map[string]Running{}
	var names []string
	for _, r := range got {
		by[r.Deliverable] = r
		names = append(names, r.Deliverable)
	}
	if strings.Join(names, ",") != "platform-prod,platform-stg,plugin,research-prod,trade-prod,trade-stg" {
		t.Fatalf("%v", names)
	}
	r := by["research-prod"]
	if r.Source != SourceWorkloads || r.Environment != "prod" || r.Pipeline != "bifrost-deliver-research" || r.Run != "bifrost-deliver-research-1" ||
		r.Commits["bifrost-research"] != "r2" || !r.Since.IsZero() || r.Reason != "" ||
		!strings.Contains(r.Note, "research/dagster-daemon runs 0.205.0-dagster, which no record of lane research built") {
		t.Errorf("research %+v", r)
	}
	if p := by["plugin"]; p.Environment != "" || p.Source != SourceRecords || !strings.Contains(p.Reason, "image builds") {
		t.Errorf("plugin %+v", p)
	}
	if p := by["trade-prod"]; p.Source != SourceRecords || p.Run != "bifrost-deliver-prod-pinned-x" {
		t.Errorf("trade prod %+v", p)
	}
	// Asked for a Trade repository, research's workloads are not read.
	*reads = 0
	if got = RunningOf(context.Background(), src, "bifrost-trade-api", now); len(got) != 2 || *reads != 0 {
		t.Errorf("trade-api: %d rows, %d workload reads", len(got), *reads)
	}
	if got = RunningOf(context.Background(), src, "bifrost-research", now); len(got) != 1 || got[0].Deliverable != "research-prod" {
		t.Errorf("filtered by research %+v", got)
	}
	// Workloads that run builds of different commits say so, and nothing else.
	tags["research/research-mcp"] = "0.206.0"
	if got = RunningOf(context.Background(), src, "bifrost-research", now); got[0].Run != "" || len(got[0].Commits) != 0 ||
		!strings.Contains(got[0].Reason, "different commits: bifrost-research r2 and r3") {
		t.Errorf("mixed research %+v", got[0])
	}
	// No workload runs a build of the lane: unknown, each workload named.
	tags["research/research-api"], tags["research/research-mcp"] = "dev", "dev"
	if got = RunningOf(context.Background(), src, "bifrost-research", now); got[0].Run != "" ||
		!strings.Contains(got[0].Reason, "no workload runs an image a record of lane research built: research/research-api runs dev") {
		t.Errorf("unbuilt research %+v", got[0])
	}
	// running-images.yaml not read: research is the one unknown entry again.
	rec.Workloads = func() ([]releases.WorkloadEnv, error) { return nil, errors.New("no file") }
	if got = RunningOf(context.Background(), src, "bifrost-research", now); len(got) != 1 || got[0].Deliverable != "research" || !strings.Contains(got[0].Reason, "image builds") {
		t.Errorf("workloads unread %+v", got)
	}
	// The records not read: research's PROD says why.
	rec, _, _ = workloadWorld(at)
	rec.Records = func(context.Context) ([]releases.Record, error) { return nil, errors.New("table unreachable") }
	src.Records = rec
	by = map[string]Running{}
	for _, r := range RunningOf(context.Background(), src, "", now) {
		by[r.Deliverable] = r
	}
	if s, ok := by["research-prod"]; !ok || s.Run != "" || !strings.Contains(s.Reason, "table unreachable") {
		t.Errorf("research unread %+v", s)
	}
}

// Research's commit is in PROD by its workloads: one placement, PROD, what
// runs and whether it has the commit; when it got there is not read.
//
// 决定 2026-12-01
func TestReachOfAnImageLaneByItsWorkloads(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	rec, _, _ := workloadWorld(at)
	w := newWorld()
	w.heads["bifrost-research"] = "r9"
	src := Sources{World: w, Table: Table{Deliverables: []Deliverable{platform, prodRow}}, Records: rec}
	o := &ordered{}
	r := ReachOf(context.Background(), src, "bifrost-research", "r1", o.within)
	if len(r.Placements) != 1 {
		t.Fatalf("research %+v", r)
	}
	if p := r.Placements[0]; p.Deliverable != "research-prod" || !p.Prod || p.Unplaced || !p.Has || p.Running != "r2" ||
		p.Run != "bifrost-deliver-research-1" || p.Brought != "" || !p.BroughtCompleted.IsZero() || p.Reason != "" {
		t.Errorf("research %+v", p)
	}
	if p := ReachOf(context.Background(), src, "bifrost-research", "r3", o.within).Placements[0]; p.Has || p.Running != "r2" {
		t.Errorf("research r3 %+v", p)
	}
}
