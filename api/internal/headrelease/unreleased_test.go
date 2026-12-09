package headrelease

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"regexp"
	"strings"
	"testing"
	"time"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// 决定 2026-12-01：系统看得见合入和发布这条路. The list is against the PROD
// environments that run a commit of the repository; STG rows, unplaced
// lanes and rows whose holdings were not read do not count as PROD, and
// when none answers the reason names what was read.
func TestProdOfPicksThePRODRows(t *testing.T) {
	since := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	running := []Running{
		{Deliverable: "platform-stg", Environment: "stg", Pipeline: "bifrost-deliver-platform", Commits: map[string]string{"bifrost-platform": "S"}},
		{Deliverable: "platform-prod", Environment: "prod", Pipeline: "bifrost-deliver-platform-prod", Source: SourceRecords, Run: "r1", Since: since, Commits: map[string]string{"bifrost-platform": "P"}},
		{Deliverable: "research", Reason: "image builds"},
	}
	prod, why := ProdOf(running, "bifrost-platform")
	if why != "" || len(prod) != 1 || prod[0].Commit != "P" || prod[0].Run != "r1" || !prod[0].Since.Equal(since) || prod[0].Source != SourceRecords {
		t.Fatalf("%+v %q", prod, why)
	}
	if _, why = ProdOf(running[2:], "bifrost-research"); !strings.Contains(why, "research: image builds") {
		t.Errorf("unplaced: %q", why)
	}
	failed := []Running{{Deliverable: "platform-prod", Environment: "prod", Reason: "the runs were not read"}}
	if _, why = ProdOf(failed, "bifrost-platform"); !strings.Contains(why, "platform-prod: the runs were not read") {
		t.Errorf("unread prod: %q", why)
	}
	if _, why = ProdOf(running[:1], "bifrost-platform"); !strings.Contains(why, "no environment") {
		t.Errorf("stg only: %q", why)
	}
	other := []Running{{Deliverable: "trade-prod", Environment: "prod", Commits: map[string]string{"bifrost-trade-api": "T"}}}
	if _, why = ProdOf(other, "bifrost-platform"); !strings.Contains(why, "names no commit of bifrost-platform") {
		t.Errorf("prod without the repo: %q", why)
	}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. A commit entered main with the
// first recorded landing that brought it: its own, or that of a newer
// commit (a landing of several commits lands its top one); with no landing
// it is its commit date.
func TestEnteredMainFromTheLandings(t *testing.T) {
	t0 := time.Date(2026, 12, 1, 6, 0, 0, 0, time.UTC)
	commits := []deliveryview.GiteaCommit{
		{SHA: "c4", Message: "four", Committed: t0.Add(4 * time.Hour)},
		{SHA: "c3", Message: "three\n\nbody", Committed: t0.Add(3 * time.Hour)},
		{SHA: "c2", Message: "two", Committed: t0.Add(2 * time.Hour)},
		{SHA: "c1", Message: "one", Committed: t0.Add(time.Hour)},
	}
	runs := []deliveryview.Run{
		{Pipeline: deliveryview.LandPipeline, Outcome: "landed", LandedCommit: "c3", CompletedAt: t0.Add(200 * time.Minute)},
		{Pipeline: deliveryview.LandPipeline, Outcome: "landed-not-as-tested", LandedCommit: "c3", CompletedAt: t0.Add(190 * time.Minute)},
		{Pipeline: deliveryview.LandPipeline, Outcome: "refused", LandedCommit: "c4", CompletedAt: t0.Add(5 * time.Hour)},
		{Pipeline: "bifrost-ci-platform", Outcome: "landed", LandedCommit: "c4", CompletedAt: t0.Add(5 * time.Hour)},
	}
	got := EnteredMain(commits, runs)
	want := []struct {
		at     time.Time
		source string
	}{
		{t0.Add(4 * time.Hour), EnteredCommitted},
		{t0.Add(190 * time.Minute), EnteredLanding},
		{t0.Add(190 * time.Minute), EnteredLanding},
		{t0.Add(190 * time.Minute), EnteredLanding},
	}
	for i, w := range want {
		if !got[i].EnteredMain.Equal(w.at) || got[i].EnteredSource != w.source {
			t.Errorf("%s: %v %s", got[i].Commit, got[i].EnteredMain, got[i].EnteredSource)
		}
	}
	if got[1].Title != "three" {
		t.Errorf("title %q", got[1].Title)
	}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. With two PROD environments the
// list is against the one furthest behind main; a list cut short at its
// bound is further behind than any complete one.
func TestFurtherBehind(t *testing.T) {
	for _, c := range []struct {
		n        int
		complete bool
		m        int
		all      bool
		want     bool
	}{
		{3, true, 2, true, true},
		{2, true, 3, true, false},
		{2, true, 2, true, false},
		{1, false, 200, true, true},
		{200, true, 1, false, false},
		{5, false, 4, false, true},
	} {
		if got := furtherBehind(c.n, c.complete, c.m, c.all); got != c.want {
			t.Errorf("furtherBehind(%d,%v,%d,%v) = %v", c.n, c.complete, c.m, c.all, got)
		}
	}
}

func unreleasedCommits(repo, sha, not, rows string) (string, string) {
	q := url.Values{}
	for k, v := range map[string]string{"sha": sha, "not": not, "limit": "50", "page": "1", "stat": "false", "files": "false", "verification": "false"} {
		q.Set(k, v)
	}
	return repo + "/commits?" + q.Encode(), rows
}

// 决定 2026-12-01：系统看得见合入和发布这条路. The route: what PROD runs from
// the platform-prod row's newest successful delivery, the commits main has
// beyond it, when each entered main and how long it has waited, the oldest
// apart; a repository whose PROD is not read is answered with the reason.
func TestUnreleasedRoute(t *testing.T) {
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	prodSHA, mainSHA := strings.Repeat("p", 40), strings.Repeat("m", 40)
	item := headRun("bifrost-deliver-platform-prod-1", "bifrost-deliver-platform-prod", at.Add(-26*time.Hour), "True", map[string]string{"revision": prodSHA})
	item.Object["status"].(map[string]any)["completionTime"] = at.Add(-25 * time.Hour).Format(time.RFC3339)
	live := NewLive(LiveDeps{Runs: func(_ context.Context, pipeline string) ([]unstructured.Unstructured, error) {
		if pipeline == "bifrost-deliver-platform-prod" {
			return []unstructured.Unstructured{item}, nil
		}
		return nil, nil
	}})
	path, rows := unreleasedCommits("bifrost-platform", mainSHA, prodSHA,
		`[{"sha":"`+mainSHA+`","commit":{"message":"newest","committer":{"date":"2026-12-01T11:00:00Z"}}},`+
			`{"sha":"c1","commit":{"message":"older","committer":{"date":"2026-11-30T09:00:00Z"}}}]`)
	gitea := map[string]string{"bifrost-platform/branches/main": `{"commit":{"id":"` + mainSHA + `"}}`, path: rows}
	get := func(_ context.Context, p string, _ int64) ([]byte, error) {
		if b, ok := gitea[p]; ok {
			return []byte(b), nil
		}
		return nil, errors.New("404 " + p)
	}
	var asked []string
	rt := UnreleasedRoute{RepoOK: regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]*$`).MatchString, Now: func() time.Time { return at },
		World: func() *Live { return live }, Get: get,
		Landings: func(_ context.Context, commits []string) ([]deliveryview.Run, error) {
			asked = commits
			return []deliveryview.Run{{Pipeline: deliveryview.LandPipeline, Outcome: "landed", LandedCommit: "c1", CompletedAt: at.Add(-20 * time.Hour)}}, nil
		}}
	call := func(q string) (int, map[string]any) {
		rec := httptest.NewRecorder()
		rt.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/unreleased"+q, nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	code, out := call("?repo=bifrost-platform")
	if code != 200 || out["count"] != float64(2) || out["complete"] != true || out["main"] != mainSHA || out["reason"] != nil {
		t.Fatalf("%d %v", code, out)
	}
	prod := out["prod"].(map[string]any)
	if prod["commit"] != prodSHA || prod["deliverable"] != "platform-prod" || prod["run"] != "bifrost-deliver-platform-prod-1" {
		t.Errorf("prod %v", prod)
	}
	commits := out["commits"].([]any)
	newest, older := commits[0].(map[string]any), commits[1].(map[string]any)
	if newest["entered_main_source"] != EnteredCommitted || newest["waiting_seconds"] != float64(3600) || newest["title"] != "newest" {
		t.Errorf("newest %v", newest)
	}
	if older["entered_main_source"] != EnteredLanding || older["waiting_seconds"] != float64(20*3600) {
		t.Errorf("older %v", older)
	}
	if oldest := out["oldest"].(map[string]any); oldest["commit"] != "c1" {
		t.Errorf("oldest %v", oldest)
	}
	// m_01M9EH4TBWWBWT801APV1H4WHW: how far each environment is behind, and a
	// commit held elsewhere.
	if pl := out["places"].([]any); len(pl) != 1 || pl[0].(map[string]any)["environment"] != "prod" || pl[0].(map[string]any)["behind"] != float64(2) ||
		pl[0].(map[string]any)["oldest"].(map[string]any)["commit"] != "c1" || out["at"] != nil {
		t.Errorf("places %v", out["places"])
	}
	if _, held := call("?repo=bifrost-platform&at=0123abc"); held["at"].([]any)[0].(map[string]any)["behind"] != float64(3) {
		t.Errorf("at %v", held["at"])
	}
	if strings.Join(asked, ",") != mainSHA+",c1" {
		t.Errorf("landings asked for %v", asked)
	}

	// PROD not read for this repository: the answer is the reason.
	if code, out = call("?repo=bifrost-research"); code != 200 || !strings.Contains(out["reason"].(string), "PROD") || out["commits"] != nil {
		t.Errorf("research %d %v", code, out)
	}
	// The landings not read: the times are the commit dates, said so.
	rt.Landings = func(context.Context, []string) ([]deliveryview.Run, error) { return nil, errors.New("db down") }
	if code, out = call("?repo=bifrost-platform"); code != 200 || !strings.Contains(out["warning"].(string), "db down") ||
		out["commits"].([]any)[1].(map[string]any)["entered_main_source"] != EnteredCommitted {
		t.Errorf("landings unread %d %v", code, out)
	}
	for _, bad := range []string{"", "?repo=", "?repo=../x", "?repo=bifrost-platform.git", "?repo=bifrost-platform&at=main"} {
		if code, _ = call(bad); code != 400 {
			t.Errorf("%q: %d", bad, code)
		}
	}
	rt.World = func() *Live { return nil }
	if code, _ = call("?repo=bifrost-platform"); code != 503 {
		t.Errorf("no world: %d", code)
	}
}
