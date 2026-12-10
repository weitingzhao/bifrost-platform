package deliveryapi

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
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
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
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
	waiting, onMain, stopped := p["waiting"].([]any), p["on_main"].([]any), p["stopped"].([]any)
	if p["main"] != "M" || len(waiting) != 1 || len(onMain) != 2 || len(stopped) != 1 {
		t.Fatalf("p %v", p)
	}
	// Waiting: c (CI green). Stopped: b, refused with nothing under way: no
	// run lands it until a new push (2026-12-04, STG 4b846d3a5: 46 of 55
	// "waiting" were refused long ago). Control: c, green, still waits.
	c, b := waiting[0].(map[string]any), stopped[0].(map[string]any)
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
	_, _, read, reason, _ := rt.mainHas(context.Background(), "r", "H", "M")
	if read || !strings.Contains(reason, "main gained more commits") {
		t.Errorf("main past the bound: %v %q", read, reason)
	}
	_, _, read, reason, _ = rt.mainHas(context.Background(), "r", "Z", "M")
	if read || !strings.Contains(reason, "more commits main lacks") {
		t.Errorf("branch past the bound: %v %q", read, reason)
	}
}

// 2026-12-04, STG 375649ee9: the first read after a restart read every
// branch one after another and used the whole 20 s. The branches of one
// repository are now read side by side, at most readyParallel at once, and
// keep Gitea's order. Control: a single branch is read once, alone.
func TestReadyQueueReadsBranchesSideBySide(t *testing.T) {
	var branches []string
	gitea := map[string]string{"p/branches/main": `{"commit":{"id":"M"}}`}
	for i := 0; i < 20; i++ {
		sha := fmt.Sprintf("H%02d", i)
		branches = append(branches, fmt.Sprintf(`{"name":"ready/b%02d","commit":{"id":"%s","message":"m"}}`, i, sha))
		gitea[commitsQuery("p", sha, "M")] = "[]"
	}
	gitea["p/branches?limit=50&page=1"] = "[" + strings.Join(branches, ",") + "]"
	var mu sync.Mutex
	now, most := 0, 0
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
		mu.Lock()
		now++
		if now > most {
			most = now
		}
		mu.Unlock()
		time.Sleep(20 * time.Millisecond)
		mu.Lock()
		now--
		mu.Unlock()
		b, ok := gitea[path]
		if !ok {
			return nil, errors.New("gitea: " + path + ": HTTP 404")
		}
		return []byte(b), nil
	}
	var heads []string
	rt := ReadyQueueRoute{Get: get, Runs: func(_ context.Context, commits []string) ([]deliveryview.Run, error) {
		heads = commits
		return nil, nil
	}}
	out := rt.readQueue(context.Background(), []deliveryview.LandingRepo{{Name: "p"}}, readyGiteaShare)
	if len(out) != 1 || len(out[0].OnMain) != 20 || most < 2 || most > readyParallel {
		t.Fatalf("on main %d, at most %d at once: %+v", len(out[0].OnMain), most, out[0])
	}
	if heads[0] != "H00" || heads[19] != "H19" {
		t.Errorf("heads out of Gitea's order: %v", heads)
	}
	most = 0
	gitea["p/branches?limit=50&page=1"] = "[" + branches[0] + "]"
	if out = rt.readQueue(context.Background(), []deliveryview.LandingRepo{{Name: "p"}}, readyGiteaShare); len(out[0].OnMain) != 1 || most != 1 {
		t.Errorf("one branch: %d at once, %+v", most, out[0])
	}
}

// 2026-12-04, STG 375649ee9: a reason showed the whole in-cluster Gitea URL,
// the text of Go's *url.Error. A reason says what went wrong, not where.
// Control: an error without an address keeps its words.
func TestReadyQueueReasonsNameNoAddress(t *testing.T) {
	err := &url.Error{Op: "Get", URL: "http://gitea-http.cicd.svc:3000/api/v1/repos/bifrost/p/branches", Err: context.DeadlineExceeded}
	if got := reasonOf(err); got != "context deadline exceeded" {
		t.Errorf("url.Error: %q", got)
	}
	if got := reasonOf(fmt.Errorf("read: %w", err)); strings.Contains(got, "http") || !strings.Contains(got, "deadline") {
		t.Errorf("wrapped: %q", got)
	}
	if got := reasonOf(errors.New(`Get "http://10.0.0.1:3000/x": refused`)); strings.Contains(got, "http") || !strings.Contains(got, "refused") {
		t.Errorf("text: %q", got)
	}
	if got := reasonOf(errors.New("gitea: p/branches/main: HTTP 404")); got != "gitea: p/branches/main: HTTP 404" {
		t.Errorf("no address: %q", got)
	}
	get := func(context.Context, string, int64) ([]byte, error) { return nil, err }
	out := ReadyQueueRoute{Get: get}.readQueue(context.Background(), []deliveryview.LandingRepo{{Name: "p"}}, readyGiteaShare)
	if strings.Contains(out[0].Reason, "gitea-http") || !strings.Contains(out[0].Reason, "main was not read: context deadline exceeded") {
		t.Errorf("reason %q", out[0].Reason)
	}
}

// 2026-12-04, STG 3009b7ab9: Gitea took more than a request's 14 s for the
// queue, cold and warm. With a cache a request answers the last read, a
// read younger than readyFresh without asking Gitea; an older one is
// answered at once and starts one read in the background, which the next
// request gets (2026-12-04, PROD f55e77a0: a request waited 20 s for it);
// the first read not ended within readyWait answers 503, and the next
// request gets it. Control: without a cache every request reads.
func TestReadyQueueCacheAnswersTheLastRead(t *testing.T) {
	defer func(w time.Duration) { readyWait = w }(readyWait)
	readyWait = 100 * time.Millisecond
	var mu sync.Mutex
	clock := time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC)
	gate, reads := make(chan struct{}), 0
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
		<-gate
		mu.Lock()
		reads++
		mu.Unlock()
		if path == "p/branches/main" {
			return []byte(`{"commit":{"id":"M"}}`), nil
		}
		return []byte(`[]`), nil
	}
	rt := ReadyQueueRoute{Get: get, Cache: &ReadyCache{},
		Repos: func(context.Context) ([]deliveryview.LandingRepo, error) {
			return []deliveryview.LandingRepo{{Name: "p"}}, nil
		},
		Now: func() time.Time { mu.Lock(); defer mu.Unlock(); return clock }}
	call := func() (int, map[string]any) {
		rec := httptest.NewRecorder()
		rt.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/ready-queue", nil))
		var out map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &out)
		return rec.Code, out
	}
	advance := func(d time.Duration) { mu.Lock(); clock = clock.Add(d); mu.Unlock() }
	count := func() int { mu.Lock(); defer mu.Unlock(); return reads }

	// The first read does not end in time: 503; once it ends, it is answered.
	if code, out := call(); code != 503 || !strings.Contains(fmt.Sprint(out["error"]), "first time") {
		t.Fatalf("cold: %d %v", code, out)
	}
	close(gate)
	deadline := time.Now().Add(2 * time.Second)
	code, out := call()
	for code != 200 && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		code, out = call()
	}
	if code != 200 || out["as_of"] != "2026-12-04T09:00:00Z" {
		t.Fatalf("after the first read: %d %v", code, out)
	}
	// Younger than readyFresh: answered without asking Gitea.
	n := count()
	advance(readyFresh / 2)
	if code, out = call(); code != 200 || out["as_of"] != "2026-12-04T09:00:00Z" || count() != n {
		t.Errorf("fresh: %d %v, %d reads after %d", code, out, count(), n)
	}
	// Older: the old read at once, a new read behind it for the next request.
	advance(readyFresh)
	if code, out = call(); code != 200 || out["as_of"] != "2026-12-04T09:00:00Z" {
		t.Errorf("stale answered at once: %d %v", code, out)
	}
	deadline = time.Now().Add(2 * time.Second)
	code, out = call()
	for out["as_of"] == "2026-12-04T09:00:00Z" && time.Now().Before(deadline) {
		time.Sleep(10 * time.Millisecond)
		code, out = call()
	}
	if code != 200 || out["as_of"] == "2026-12-04T09:00:00Z" || count() == n {
		t.Errorf("renewed: %d %v", code, out)
	}

	// Control: no cache, every request reads.
	rt.Cache = nil
	n = count()
	call()
	call()
	if count() < n+2 {
		t.Errorf("no cache: %d reads after %d", count(), n)
	}
}

// A kept read older than readyFresh is answered at once while the new read
// is under way, one read at a time.
func TestReadyQueueCacheAnswersAnOldReadWhileGiteaIsSlow(t *testing.T) {
	defer func(w time.Duration) { readyWait = w }(readyWait)
	readyWait = 50 * time.Millisecond
	at := time.Date(2026, 12, 4, 9, 0, 0, 0, time.UTC)
	gate := make(chan struct{})
	defer close(gate)
	c := &ReadyCache{kept: map[string]readyKept{"": {out: map[string]any{"as_of": "old"}, at: at}}}
	rt := ReadyQueueRoute{Cache: c, Now: func() time.Time { return at.Add(time.Hour) },
		Repos: func(context.Context) ([]deliveryview.LandingRepo, error) {
			return []deliveryview.LandingRepo{{Name: "p"}}, nil
		},
		Get: func(context.Context, string, int64) ([]byte, error) { <-gate; return nil, errors.New("late") }}
	out, ok := c.answer(context.Background(), rt, "")
	if !ok || out["as_of"] != "old" {
		t.Errorf("slow Gitea: %v %v", ok, out)
	}
	if _, again := c.answer(context.Background(), rt, ""); !again || len(c.reading) != 1 {
		t.Errorf("one read at a time: %d under way", len(c.reading))
	}
}

// 2026-12-10, PROD: each release answered 503 for the 75 s of its cold read,
// 7% of an hour's requests. A process that starts answers the read the one
// before it kept, with that read's as_of, and reads anew behind it.
// Controls: Keep off, and one that does not parse, answer 503.
func TestReadyQueueAnswersTheLastReadAfterARestart(t *testing.T) {
	defer func(w time.Duration) { readyWait = w }(readyWait)
	readyWait = 2 * time.Second
	t.Setenv("PLATFORM_DATA_DIR", t.TempDir())
	file := readyStateFile()
	slow := make(chan struct{})
	defer close(slow)
	get := func(gate bool) deliveryview.GiteaGet {
		return func(_ context.Context, path string, _ int64) ([]byte, error) {
			if gate {
				<-slow
			}
			if path == "p/branches/main" {
				return []byte(`{"commit":{"id":"M"}}`), nil
			}
			return []byte(`[]`), nil
		}
	}
	route := func(keep, gate bool) ReadyQueueRoute {
		return ReadyQueueRoute{Get: get(gate), Cache: &ReadyCache{Keep: keep},
			Repos: func(context.Context) ([]deliveryview.LandingRepo, error) {
				return []deliveryview.LandingRepo{{Name: "p"}}, nil
			}}
	}
	rt := route(true, false)
	first, ok := rt.Cache.answer(context.Background(), rt, "")
	if !ok {
		t.Fatal("the first read did not end")
	}
	for end := time.Now().Add(2 * time.Second); time.Now().Before(end); time.Sleep(5 * time.Millisecond) {
		if _, err := os.Stat(file); err == nil {
			break
		}
	}
	readyWait = 50 * time.Millisecond
	rt = route(true, true)
	out, ok := rt.Cache.answer(context.Background(), rt, "")
	if !ok || out["as_of"] != first["as_of"] || out["repos"] == nil {
		t.Errorf("after a restart: %v %v", ok, out)
	}
	if len(rt.Cache.reading) != 1 {
		t.Errorf("no read started behind it: %d", len(rt.Cache.reading))
	}
	rt = route(false, true)
	if _, ok = rt.Cache.answer(context.Background(), rt, ""); ok {
		t.Error("Keep off: answered")
	}
	if err := os.WriteFile(file, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	rt = route(true, true)
	if _, ok = rt.Cache.answer(context.Background(), rt, ""); ok {
		t.Error("a broken state file: answered")
	}
}

// 2026-12-04, STG 29042cf37: five branches with a green CI run of days ago,
// their landing runs long gone (kept 3 days), read as waiting. A branch with
// a green CI or no run, nothing under way, pushed more than readyIdle ago is
// stopped. Controls: the same branch pushed an hour ago waits; one landing
// or with CI under way waits however old; no push or commit time waits.
func TestReadyQueueIdleBranchesAreStopped(t *testing.T) {
	now := time.Date(2026, 12, 4, 12, 0, 0, 0, time.UTC)
	b := func(state string, pushed, committed time.Duration) deliveryview.ReadyBranch {
		x := deliveryview.ReadyBranch{State: state}
		if pushed > 0 {
			x.PushedAt = now.Add(-pushed)
		}
		if committed > 0 {
			x.CommittedAt = now.Add(-committed)
		}
		return x
	}
	for _, c := range []struct {
		name string
		in   deliveryview.ReadyBranch
		want bool
	}{
		{"green, pushed two days ago", b(deliveryview.ReadyCIGreen, 48*time.Hour, 0), true},
		{"no run, committed two days ago", b(deliveryview.ReadyNoRun, 0, 48*time.Hour), true},
		{"refused, an hour ago", b(deliveryview.ReadyRefused, time.Hour, 0), true},
		{"ci red", b(deliveryview.ReadyCIRed, 0, 0), true},
		{"green, pushed an hour ago", b(deliveryview.ReadyCIGreen, time.Hour, 0), false},
		{"landing, two days old", b("landing", 48*time.Hour, 0), false},
		{"ci running, two days old", b("ci_running", 48*time.Hour, 0), false},
		{"green, no time read", b(deliveryview.ReadyCIGreen, 0, 0), false},
	} {
		if got := stopped(c.in, now); got != c.want {
			t.Errorf("%s: %v", c.name, got)
		}
	}
}

// 2026-12-05: infra ready/engine-stg-2bbbcba stayed waiting after its patch
// landed as 69458860 under another Change-Id. Through the queue: e's one
// commit (Ie) is not on main by Change-Id, main gained 69458860 (I7c) with
// the same file, so e is on main by content (one commit list with files,
// then one contents read of the file's directory at each head). Controls:
// f's file differs on main, and g's directory is not read at its head (a
// Gitea error): both stay waiting; h has no commit since on main, so
// nothing is read by content.
func TestReadyQueueOnMainByContent(t *testing.T) {
	filesQuery := func(sha, not string) string {
		q := url.Values{}
		for k, v := range map[string]string{"sha": sha, "not": not, "limit": "50", "page": "1", "stat": "false", "files": "true", "verification": "false"} {
			q.Set(k, v)
		}
		return "p/commits?" + q.Encode()
	}
	const file = "k8s/overlays/platform-stg/ui-engine.yaml"
	const dir = "p/contents/k8s/overlays/platform-stg?ref="
	withFiles := func(sha string) string {
		return fmt.Sprintf(`[{"sha":%q,"commit":{"message":"m"},"parents":[{"sha":"base"}],"files":[{"filename":%q,"status":"modified"}]}]`, sha, file)
	}
	listing := func(id string) string {
		return `[{"path":"` + file + `","type":"file","sha":"` + id + `"},{"path":"k8s/overlays/platform-stg/sub","type":"dir","sha":"d"}]`
	}
	landed := "[" + commitRow("69458860", "e again", "I7c") + "]"
	gitea := map[string]string{
		"p/branches/main": `{"commit":{"id":"M"}}`,
		"p/branches?limit=50&page=1": `[{"name":"ready/e","commit":{"id":"E","message":"e\n\nChange-Id: Ie"}},` +
			`{"name":"ready/f","commit":{"id":"F","message":"f\n\nChange-Id: If"}},` +
			`{"name":"ready/g","commit":{"id":"G","message":"g\n\nChange-Id: Ig"}},` +
			`{"name":"ready/h","commit":{"id":"H","message":"h\n\nChange-Id: Ih"}}]`,
		dir + "M":                   listing("blob1"),
		commitsQuery("p", "E", "M"): "[" + commitRow("E", "e", "Ie") + "]",
		commitsQuery("p", "M", "E"): landed,
		filesQuery("E", "M"):        withFiles("E"),
		dir + "E":                   listing("blob1"),
		commitsQuery("p", "F", "M"): "[" + commitRow("F", "f", "If") + "]",
		commitsQuery("p", "M", "F"): landed,
		filesQuery("F", "M"):        withFiles("F"),
		dir + "F":                   listing("blob2"),
		commitsQuery("p", "G", "M"): "[" + commitRow("G", "g", "Ig") + "]",
		commitsQuery("p", "M", "G"): landed,
		filesQuery("G", "M"):        withFiles("G"),
		commitsQuery("p", "H", "M"): "[" + commitRow("H", "h", "Ih") + "]",
		commitsQuery("p", "M", "H"): "[]",
	}
	var mu sync.Mutex
	asked := map[string]int{}
	get := func(_ context.Context, path string, _ int64) ([]byte, error) {
		mu.Lock()
		asked[path]++
		mu.Unlock()
		b, ok := gitea[path]
		if !ok {
			return nil, errors.New("gitea: " + path + ": HTTP 404")
		}
		return []byte(b), nil
	}
	out := ReadyQueueRoute{Get: get}.readQueue(context.Background(), []deliveryview.LandingRepo{{Name: "p"}}, readyGiteaShare)
	if len(out) != 1 || len(out[0].OnMain) != 1 || len(out[0].Waiting) != 3 {
		t.Fatalf("%+v", out)
	}
	if e := out[0].OnMain[0]; e.Branch != "ready/e" || e.OnMainBy != "content" || e.State != "on_main" || !e.MainRead {
		t.Errorf("e %+v", e)
	}
	for _, b := range out[0].Waiting {
		if b.OnMain || b.OnMainBy != "" || !b.MainRead {
			t.Errorf("%s %+v", b.Branch, b)
		}
	}
	if asked[filesQuery("E", "M")] != 1 || asked[dir+"E"] != 1 || asked[filesQuery("H", "M")] != 0 {
		t.Errorf("reads %v", asked)
	}
}
