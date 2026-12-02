package deliveryapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

func commitsQuery(repo, sha, not string) string {
	q := url.Values{}
	for k, v := range map[string]string{"sha": sha, "not": not, "limit": "50", "page": "1", "stat": "false", "files": "false", "verification": "false"} {
		q.Set(k, v)
	}
	return repo + "/commits?" + q.Encode()
}

func commitRow(sha, title, id string) string {
	msg := title
	if id != "" {
		msg += "\n\nChange-Id: " + id
	}
	b, _ := json.Marshal(map[string]any{"sha": sha, "commit": map[string]any{"message": msg, "committer": map[string]any{"date": "2026-12-01T09:00:00Z"}}})
	return string(b)
}

// 决定 2026-12-01：系统看得见合入和发布这条路. One read of the queue: each
// landing repository's ready/ branches with their state, the ones main
// already has listed apart, oldest push first; the recorded runs read once
// for every head, the runs under way once per pipeline.
func TestReadyQueueRoute(t *testing.T) {
	at := time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC)
	gitea := map[string]string{
		"p/branches/main": `{"commit":{"id":"M"}}`,
		"p/branches?limit=50&page=1": `[{"name":"main","commit":{"id":"M","message":"x"}},` +
			`{"name":"ready/a","commit":{"id":"A","message":"add a\n\nChange-Id: Ia","timestamp":"2026-12-01T08:00:00Z"}},` +
			`{"name":"ready/b","commit":{"id":"B","message":"add b\n\nChange-Id: Ib"}},` +
			`{"name":"ready/c","commit":{"id":"C","message":"add c\n\nChange-Id: Ic"}},` +
			`{"name":"ready/d","commit":{"id":"D","message":"old"}}]`,
		commitsQuery("p", "A", "M"): "[" + commitRow("A", "add a", "Ia") + "]",
		commitsQuery("p", "M", "A"): "[" + commitRow("L", "add a, rebased", "Ia") + "]",
		commitsQuery("p", "B", "M"): "[" + commitRow("B", "add b", "Ib") + "]",
		commitsQuery("p", "M", "B"): "[]",
		commitsQuery("p", "C", "M"): "[" + commitRow("C", "add c", "Ic") + "]",
		commitsQuery("p", "M", "C"): "[" + commitRow("X", "other", "Ix") + "]",
		commitsQuery("p", "D", "M"): "[]",
		"q/branches/main":           `{"commit":{"id":"N"}}`,
	}
	gets := 0
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
		gets++
		b, ok := gitea[path]
		if !ok {
			return nil, errors.New("gitea: " + path + ": HTTP 404")
		}
		return []byte(b), nil
	}
	var runReads [][]string
	liveReads := map[string]int{}
	rt := ReadyQueueRoute{
		Repos: func(context.Context) ([]deliveryview.LandingRepo, error) {
			return []deliveryview.LandingRepo{{Name: "p", CIPipeline: "ci-p"}, {Name: "q", CIPipeline: "ci-q"}}, nil
		},
		Get: get,
		Runs: func(_ context.Context, commits []string) ([]deliveryview.Run, error) {
			runReads = append(runReads, commits)
			return []deliveryview.Run{
				{Run: "land-b", Pipeline: deliveryview.LandPipeline, Revision: "B", Outcome: "refused", RefusalID: "behind-main", Refusal: "refused: behind", CreatedAt: at.Add(-3 * time.Hour)},
				{Run: "ci-c", Kind: "ci", Revision: "C", Result: "Succeeded", CreatedAt: at.Add(-4 * time.Hour), CompletedAt: at.Add(-time.Hour)},
			}, nil
		},
		Live: func(_ context.Context, pipeline string) ([]deliveryview.LiveRun, error) {
			liveReads[pipeline]++
			if pipeline == "ci-p" {
				return []deliveryview.LiveRun{{Name: "ci-a", Pipeline: "ci-p", Running: true, Params: map[string]string{"revision": "A"}, Created: at.Add(-time.Minute)}}, nil
			}
			return nil, nil
		},
		Now: func() time.Time { return at },
	}
	call := func(q string) (int, map[string]any) {
		rec := httptest.NewRecorder()
		rt.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/ready-queue"+q, nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	code, out := call("")
	repos, _ := out["repos"].([]any)
	if code != 200 || len(repos) != 2 || out["as_of"] != "2026-12-01T12:00:00Z" {
		t.Fatalf("%d %v", code, out)
	}
	p := repos[0].(map[string]any)
	waiting, onMain := p["waiting"].([]any), p["on_main"].([]any)
	if p["main"] != "M" || len(waiting) != 2 || len(onMain) != 2 {
		t.Fatalf("p %v", p)
	}
	// Waiting, oldest push first: c (CI green, pushed 4h ago), then b (refused, 3h ago), though Gitea lists b first.
	c, b := waiting[0].(map[string]any), waiting[1].(map[string]any)
	if b["branch"] != "ready/b" || b["state"] != "refused" || b["refusal_id"] != "behind-main" || b["refusal"] != "refused: behind" || b["pushed_at"] != "2026-12-01T09:00:00Z" {
		t.Errorf("b %v", b)
	}
	if c["branch"] != "ready/c" || c["state"] != "ci_green" || c["run"] != "ci-c" || c["ahead"] != float64(1) {
		t.Errorf("c %v", c)
	}
	// On main: a by its Change-Id (main has it rebased, a CI run of the old
	// head still under way), d by ancestry.
	a, d := onMain[0].(map[string]any), onMain[1].(map[string]any)
	if a["branch"] != "ready/a" || a["on_main_by"] != "change_id" || a["state"] != "on_main" || a["change_id"] != "Ia" || d["branch"] != "ready/d" || d["on_main_by"] != "ancestor" {
		t.Errorf("on main %v %v", a, d)
	}
	q := repos[1].(map[string]any)
	if q["repo"] != "q" || !strings.Contains(q["reason"].(string), "branches were not read") {
		t.Errorf("q %v", q)
	}
	if len(runReads) != 1 || strings.Join(runReads[0], ",") != "A,B,C,D" || liveReads[deliveryview.LandPipeline] != 1 || liveReads["ci-p"] != 1 || liveReads["ci-q"] != 1 {
		t.Errorf("reads %v %v", runReads, liveReads)
	}

	// repo= keeps one repository; one that does not land says so.
	if code, out = call("?repo=p"); code != 200 || len(out["repos"].([]any)) != 1 {
		t.Errorf("repo=p %d %v", code, out)
	}
	if code, out = call("?repo=other"); code != 200 || !strings.Contains(fmt.Sprint(out["repos"]), "is not in LANDING_REPOS") {
		t.Errorf("repo=other %d %v", code, out)
	}
	for _, bad := range []string{"?repo=x/y", "?repo=p.git", "?repo="} {
		if code, _ = call(bad); code != 400 {
			t.Errorf("%s: %d", bad, code)
		}
	}

	// The list of landing repositories not read: a named repository is still
	// read, with the reason beside it; none named reads none.
	rt.Repos = func(context.Context) ([]deliveryview.LandingRepo, error) { return nil, errors.New("forbidden") }
	code, out = call("?repo=p")
	if code != 200 || !strings.Contains(fmt.Sprint(out["landing_repos_reason"]), "forbidden") || len(out["repos"].([]any)) != 1 {
		t.Errorf("repos unread %d %v", code, out)
	}
	if code, out = call(""); code != 200 || len(out["repos"].([]any)) != 0 {
		t.Errorf("repos unread, none named %d %v", code, out)
	}

	// The ledger and the cluster not connected: each branch says so.
	rt.Repos, rt.Runs, rt.Live = nil, nil, nil
	code, out = call("?repo=p")
	first := out["repos"].([]any)[0].(map[string]any)["waiting"].([]any)[0].(map[string]any)
	if code != 200 || !strings.Contains(first["reason"].(string), "evidence ledger is not connected") || !strings.Contains(first["reason"].(string), "runs are not connected") {
		t.Errorf("unconnected %d %v", code, first)
	}
	rt.Get = nil
	if code, _ = call(""); code != 503 {
		t.Errorf("no Gitea: %d", code)
	}
}

// 决定 2026-12-01：系统看得见合入和发布这条路. A list cut short at its bound is
// not read as an answer: a branch with more commits main lacks than the
// pages read, or main having gained more since than the pages read without
// finding the change, leaves whether main has it unread.
func TestReadyQueueMainHasBounds(t *testing.T) {
	full := make([]string, 50)
	for i := range full {
		full[i] = commitRow(fmt.Sprintf("s%d", i), "t", "")
	}
	page := "[" + strings.Join(full, ",") + "]"
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
		if strings.Contains(path, "sha=H") {
			if strings.Contains(path, "page=1") {
				return []byte("[" + commitRow("H", "h", "Ih") + "]"), nil
			}
		}
		return []byte(page), nil
	}
	rt := ReadyQueueRoute{Get: get}
	_, _, read, reason := rt.mainHas(context.Background(), "r", "H", "M")
	if read || !strings.Contains(reason, "main gained more commits") {
		t.Errorf("main past the bound: %v %q", read, reason)
	}
	_, _, read, reason = rt.mainHas(context.Background(), "r", "Z", "M")
	if read || !strings.Contains(reason, "more commits main lacks") {
		t.Errorf("branch past the bound: %v %q", read, reason)
	}
}
