package headrelease

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"regexp"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

var prodRow = Deliverable{Name: "platform-prod", Environment: "prod", Pipeline: "bifrost-deliver-platform-prod", Commits: []Commit{
	{Repo: "bifrost-platform", Param: "revision"},
	{Repo: "bifrost-ui", Param: "uiRevision", TestedWith: "bifrost-platform"},
}}

// ordered is a linear history: a commit is in another's history when it is
// not later in the alphabet. ancestry counts the reads.
type ordered struct {
	calls int
	fail  string // a commit whose ancestry read fails
}

func (o *ordered) within(_ context.Context, _, ancestor, commit string) (bool, error) {
	o.calls++
	if commit == o.fail {
		return false, errors.New("gitea: HTTP 502")
	}
	return ancestor <= commit, nil
}

// The delivery page's question of any commit: is it on main, and in what each
// environment runs; which kept delivery brought it.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestReachOfSaysMainAndEachEnvironment(t *testing.T) {
	w := newWorld()
	w.heads["bifrost-platform"] = "e"
	w.runs["bifrost-deliver-platform"] = []Run{
		{Name: "s5", Params: map[string]string{"revision": "d"}, Status: RunRunning},
		{Name: "s4", Params: map[string]string{"revision": "d"}, Status: RunSucceeded},
		{Name: "s3", Params: map[string]string{"revision": "c"}, Status: RunSucceeded},
		{Name: "s2", Params: map[string]string{"revision": "b"}, Status: RunFailed},
		{Name: "s1", Params: map[string]string{"revision": "a"}, Status: RunSucceeded},
	}
	w.runs["bifrost-deliver-platform-prod"] = []Run{
		{Name: "p2", Params: map[string]string{"revision": "c"}, Status: RunFailed},
		{Name: "p1", Params: map[string]string{"revision": "a"}, Status: RunSucceeded},
	}
	table := Table{Deliverables: []Deliverable{prodRow, platform}}
	o := &ordered{}
	r := ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "b", o.within)
	if !r.MainRead || !r.OnMain || r.MainReason != "" || len(r.Placements) != 2 {
		t.Fatalf("%+v", r)
	}
	prod, stg := r.Placements[0], r.Placements[1]
	// STG runs d (s4), which has b; s3 (c) has it too, s1 (a) does not: s3 brought it.
	if stg.Deliverable != "platform-stg" || stg.Prod || !stg.Has || stg.Running != "d" || stg.Run != "s4" || stg.Brought != "s3" || stg.Reason != "" || stg.Underway != "" {
		t.Errorf("stg %+v", stg)
	}
	if prod.Deliverable != "platform-prod" || !prod.Prod || prod.Has || prod.Running != "a" || prod.Brought != "" || prod.Failed != "" {
		t.Errorf("prod %+v", prod)
	}
	// A delivery of exactly this commit running, or failed, is named.
	r = ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "d", o.within)
	if p := r.Placements[1]; !p.Has || p.Brought != "s4" || p.Underway != "s5" {
		t.Errorf("stg of d %+v", p)
	}
	if r = ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "c", o.within); r.Placements[0].Failed != "p2" || r.Placements[0].Has {
		t.Errorf("prod of c %+v", r.Placements[0])
	}
	// Not on main is read as such; a repository no row holds has no placement.
	if r = ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "f", o.within); !r.MainRead || r.OnMain {
		t.Errorf("f %+v", r)
	}
	if r = ReachOf(context.Background(), Sources{World: w, Table: table}, "another-repo", "a", o.within); len(r.Placements) != 0 {
		t.Errorf("another repo %+v", r.Placements)
	}
}

// What was not read stays unread with the reason: main, a pipeline's runs,
// an ancestry read, no kept success. The walk back stops at its bound and
// then names no delivery.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestReachOfLeavesUnreadPartsUnread(t *testing.T) {
	w := &failingRuns{world: newWorld(), fail: "bifrost-deliver-platform-prod"}
	w.heads["bifrost-platform"] = "e"
	o := &ordered{fail: "e"}
	table := Table{Deliverables: []Deliverable{prodRow, platform}}
	r := ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "b", o.within)
	if r.MainRead || !strings.Contains(r.MainReason, "502") {
		t.Errorf("main %+v", r)
	}
	if p := r.Placements[0]; p.Has || !strings.Contains(p.Reason, "were not read") {
		t.Errorf("prod %+v", p)
	}
	if p := r.Placements[1]; p.Has || !strings.Contains(p.Reason, "no successful delivery") {
		t.Errorf("stg %+v", p)
	}
	var many []Run
	for i := 0; i < broughtWalk+3; i++ {
		many = append(many, Run{Name: "s" + string(rune('a'+i)), Params: map[string]string{"revision": "z" + string(rune('z'-i))}, Status: RunSucceeded})
	}
	w.runs["bifrost-deliver-platform"] = many
	o = &ordered{}
	r = ReachOf(context.Background(), Sources{World: w, Table: table}, "bifrost-platform", "b", o.within)
	if p := r.Placements[1]; !p.Has || p.Brought != "" || o.calls != broughtWalk+1 {
		t.Errorf("walk bound: %+v after %d reads", p, o.calls)
	}
}

type failingRuns struct {
	*world
	fail string
}

func (f *failingRuns) Runs(ctx context.Context, pipeline string) ([]Run, error) {
	if pipeline == f.fail {
		return nil, errors.New("cluster unreachable")
	}
	return f.world.Runs(ctx, pipeline)
}

// Without a commit the route says what every deliverable's environment runs,
// with when it was read and why when it was not.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestRunningOfEveryDeliverable(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	w := &failingRuns{world: newWorld(), fail: "bifrost-deliver-platform-prod"}
	w.runs["bifrost-deliver-platform"] = []Run{
		{Name: "s2", Params: map[string]string{"revision": "b"}, Status: RunRunning},
		{Name: "s1", Params: map[string]string{"revision": "a", "uiRevision": "u", "infraRevision": "i"}, Status: RunSucceeded, Completed: at.Add(-time.Hour)},
	}
	table := Table{Deliverables: []Deliverable{platform, prodRow}}
	got := RunningOf(context.Background(), Sources{World: w, Table: table}, "", func() time.Time { return at })
	if len(got) != 2 || got[0].Deliverable != "platform-prod" || got[1].Deliverable != "platform-stg" {
		t.Fatalf("%+v", got)
	}
	if p := got[0]; p.Run != "" || len(p.Commits) != 0 || !strings.Contains(p.Reason, "were not read") || !p.ReadAt.Equal(at) {
		t.Errorf("prod %+v", p)
	}
	if s := got[1]; s.Run != "s1" || s.Commits["bifrost-platform"] != "a" || s.Commits["bifrost-ui"] != "u" || s.Commits["bifrost-trade-infra"] != "i" ||
		!s.Since.Equal(at.Add(-time.Hour)) || s.Reason != "" || s.Environment != "stg" {
		t.Errorf("stg %+v", s)
	}
	if got = RunningOf(context.Background(), Sources{World: w, Table: table}, "bifrost-trade-infra", func() time.Time { return at }); len(got) != 1 || got[0].Deliverable != "platform-stg" {
		t.Errorf("filtered by infra %+v", got)
	}
	w.fail = ""
	if got = RunningOf(context.Background(), Sources{World: w, Table: table}, "bifrost-ui", func() time.Time { return at }); len(got) != 2 || !strings.Contains(got[0].Reason, "no successful delivery") {
		t.Errorf("prod with no kept success %+v", got)
	}
}

// The route without commit answers the list; a bad repo is refused; with a
// commit it is the question it always was.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestReleasedRouteWithoutCommit(t *testing.T) {
	at := time.Date(2026, 12, 1, 9, 0, 0, 0, time.UTC)
	item := headRun("bifrost-deliver-platform-1", "bifrost-deliver-platform", at.Add(-2*time.Hour), "True", map[string]string{"revision": strings.Repeat("a", 40)})
	item.Object["status"].(map[string]any)["completionTime"] = at.Add(-time.Hour).Format(time.RFC3339)
	live := NewLive(LiveDeps{Runs: func(_ context.Context, pipeline string) ([]unstructured.Unstructured, error) {
		if pipeline == "bifrost-deliver-platform" {
			return []unstructured.Unstructured{item}, nil
		}
		return nil, nil
	}})
	name := regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`)
	route := ReleasedRoute{RepoOK: name.MatchString, CommitOK: regexp.MustCompile(`^[0-9a-f]{40}$`).MatchString,
		World: func() *Live { return live }, Now: func() time.Time { return at }}
	get := func(q string) (int, map[string]any) {
		rec := httptest.NewRecorder()
		route.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/released"+q, nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	code, out := get("")
	running, _ := out["running"].([]any)
	if code != 200 || out["as_of"] != "2026-12-01T09:00:00Z" || len(running) != 2 {
		t.Fatalf("%d %v", code, out)
	}
	stg := running[1].(map[string]any)
	if stg["deliverable"] != "platform-stg" || stg["run"] != "bifrost-deliver-platform-1" || stg["since"] != "2026-12-01T08:00:00Z" ||
		stg["commits"].(map[string]any)["bifrost-platform"] != strings.Repeat("a", 40) || stg["read_at"] != "2026-12-01T09:00:00Z" {
		t.Errorf("stg %v", stg)
	}
	if code, out = get("?repo=bifrost-trade-infra"); code != 200 || len(out["running"].([]any)) != 1 {
		t.Errorf("filtered %d %v", code, out)
	}
	for _, q := range []string{"?repo=../x", "?repo=bifrost-platform.git", "?repo=bifrost-platform&commit=abc"} {
		if code, out = get(q); code != 400 {
			t.Errorf("%s: %d %v", q, code, out)
		}
	}
	route.World = func() *Live { return nil }
	if code, _ = get(""); code != 503 {
		t.Errorf("no world %d", code)
	}
}
