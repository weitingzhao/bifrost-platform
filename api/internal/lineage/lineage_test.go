package lineage

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/bus/wallrefusal"
	"github.com/weitingzhao/bifrost-platform/api/internal/threadtitles"
)

const (
	cidX = "I1111111111111111111111111111111111111111"
	cidY = "I2222222222222222222222222222222222222222"
	cidZ = "I3333333333333333333333333333333333333333"
	cidG = "I4444444444444444444444444444444444444444"
	cidB = "I5555555555555555555555555555555555555555"
	cidK = "I6666666666666666666666666666666666666666"
	task = "t_01M4XW5Z7AC7CTA9P0YDGACGPG"
	lane = "agent/" + task + "/a1"
)

func TestParseMessage(t *testing.T) {
	msg := "fix: thing\n\nbody line\nNot-A-Trailer here: x\n\n" +
		"Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n" +
		"Claude-Session: local_a\nClaude-Session: local_b\nClaude-Transcript: t1\nChange-Id: " + cidX + "\n"
	subject, tr := parseMessage(msg)
	if subject != "fix: thing" {
		t.Fatalf("subject = %q", subject)
	}
	if tr.session != "local_a" || tr.transcript != "t1" || tr.changeID != cidX || !tr.agent {
		t.Fatalf("trailers = %+v (first session must win)", tr)
	}
	if _, tr := parseMessage("Claude-Session: local_x"); tr.session != "" {
		t.Fatalf("a one-line message has no trailer block, got %+v", tr)
	}
	if _, tr := parseMessage("subject\n\nCo-Authored-By: Someone <a@b>"); tr.agent {
		t.Fatal("non-Claude co-author counted as agent")
	}
	for _, bad := range []string{"t_bad", "t_Z1M4XW5Z7AC7CTA9P0YDGACGPG", "t_01M4XW5Z7AC7CTA9P0YDGACGPI", "t_01M4XW5Z7AC7CTA9P0YDGACGP",
		"t_01m4xw5z7ac7cta9p0ydgacgpg"} {
		if _, tr := parseMessage("subject\n\nAgentrt-Task: " + bad + "\nAgentrt-Task: " + task + "\nAgentrt-Task: t_01M4XW5Z7SC6YN6KEN3JXF8CFV"); tr.task != task {
			t.Fatalf("after %s, task = %q: a malformed id is skipped and the first well-formed one wins", bad, tr.task)
		}
	}
	// A squash keeps one task, the first of its trailer block; tasks in the
	// body are not read (the trailer block is the last paragraph).
	if _, tr := parseMessage("batch: squash\n\n* a\n\nAgentrt-Task: t_01M4XW5Z7SC6YN6KEN3JXF8CFV\n\nAgentrt-Task: " + task); tr.task != task {
		t.Fatalf("squash task = %q", tr.task)
	}
}

// A commit that carries only its task (no session, no Change-Id) is listed,
// on main and on a branch, in the thread list and in the graph.
func TestTaskOnlyCommits(t *testing.T) {
	at := time.Date(2026, 10, 6, 12, 0, 0, 0, time.UTC)
	onMain := giteaCommit{SHA: "t01", Msg: "agentrt: on main\n\nAgentrt-Task: " + task, At: at}
	onLane := giteaCommit{SHA: "t02", Msg: "agentrt: on a lane\n\nAgentrt-Task: " + task, At: at.Add(time.Hour), Parents: []string{"t01"}}
	sc := repoScan{repo: "r1", def: "main", main: []giteaCommit{onMain}, branches: map[string][]giteaCommit{lane: {onLane, onMain}}}
	threads := map[string]*threadAcc{}
	collect(sc, threads)
	got := map[string]string{}
	for _, th := range finish(threads) {
		for _, rc := range th.Repos {
			for _, c := range rc.Commits {
				got[c.SHA] = c.Ref + "|" + c.Task
			}
		}
	}
	if got["t01"] != "main|"+task || got["t02"] != lane+"|"+task {
		t.Fatalf("task-only commits = %v", got)
	}
	g := buildGraph([]repoScan{sc}, nil)
	if len(g) != 1 || len(g[0].Main) != 1 || g[0].Main[0].Task != task {
		t.Fatalf("graph main = %+v", g)
	}
}

func TestChangeIDsAnywhere(t *testing.T) {
	msg := "batch\n\n* one\n\nChange-Id: " + cidY + "\n\n* two\nChange-Id: " + cidZ + "\n\nChange-Id: " + cidB
	got := changeIDsAnywhere(msg)
	if strings.Join(got, ",") != cidY+","+cidZ+","+cidB {
		t.Fatalf("got %v", got)
	}
}

type fakeCommit struct {
	sha, msg string
	at       time.Time
}

// parentOf lays each history out as a chain: a commit's parent is the next (older) one.
func parentOf(h []fakeCommit, i int) []any {
	if i+1 < len(h) {
		return []any{map[string]any{"sha": h[i+1].sha}}
	}
	return []any{}
}

func fakeGitea(t *testing.T, now time.Time) *httptest.Server {
	t.Helper()
	day := func(d int) time.Time { return now.AddDate(0, 0, -d) }
	A := fakeCommit{"aaa", "feat: a (0.50.0)\n\nClaude-Session: local_s1\nClaude-Transcript: t1\nChange-Id: " + cidX, day(1)}
	B := fakeCommit{"bbb", "batch: squash\n\n* fix: e\n\nChange-Id: " + cidY + "\n\nCo-Authored-By: Claude Opus 5.5 <x>\nChange-Id: " + cidB, day(2)}
	C := fakeCommit{"ccc", "chore: c\n\nCo-Authored-By: Claude Opus 5.5 <x>", day(3)}
	G := fakeCommit{"ggg", "cursor: g\n\nChange-Id: " + cidG, day(4)}
	Old := fakeCommit{"old", "old\n\nClaude-Session: local_s9", day(40)}
	Anc := fakeCommit{"anc", "wip: abandoned\n\nClaude-Session: local_s7", day(80)}
	D := fakeCommit{"ddd", "feat: a (0.48.0)\n\nClaude-Session: local_s1\nChange-Id: " + cidX, day(5)}
	E := fakeCommit{"eee", "fix: e\n\nClaude-Session: local_s1\nClaude-Transcript: t2\nChange-Id: " + cidY, day(6)}
	F := fakeCommit{"fff", "feat: f\n\nClaude-Session: local_s2\nChange-Id: " + cidZ, day(2)}
	H := fakeCommit{"hhh", "chore: c\n\nClaude-Session: https://claude.ai/code/session_x", day(3)}
	K := fakeCommit{"kkk", "agentrt: the task's work\n\nAgentrt-Task: " + task + "\nChange-Id: " + cidK + "\nWork: W-31", day(1)}
	history := map[string][]fakeCommit{
		"main":    {A, B, C, G, Old},
		"lane-1":  {D, E, A, B, C, G, Old},
		"lane-2":  {F, A, B, C, G, Old},
		"lane-3":  {H, A, B, C, G, Old},
		lane:      {K, A, B, C, G, Old},
		"stale":   {Old},
		"ancient": {Anc},
	}
	mux := http.NewServeMux()
	write := func(w http.ResponseWriter, v any) { _ = json.NewEncoder(w).Encode(v) }
	mux.HandleFunc("/api/v1/orgs/bifrost/repos", func(w http.ResponseWriter, r *http.Request) {
		if u, p, _ := r.BasicAuth(); u != "tok" || p != "pw" {
			http.Error(w, "auth", http.StatusUnauthorized)
			return
		}
		write(w, []map[string]any{
			{"name": "r1", "default_branch": "main"},
			{"name": "gone", "archived": true},
		})
	})
	mux.HandleFunc("/api/v1/repos/bifrost/r1/branches", func(w http.ResponseWriter, r *http.Request) {
		var out []map[string]any
		for _, b := range []string{"main", "lane-1", "lane-2", "lane-3", lane, "stale", "ancient"} {
			out = append(out, map[string]any{"name": b, "commit": map[string]any{"id": history[b][0].sha, "timestamp": history[b][0].at}})
		}
		write(w, out)
	})
	mux.HandleFunc("/api/v1/repos/bifrost/r1/commits", func(w http.ResponseWriter, r *http.Request) {
		var out []map[string]any
		if r.URL.Query().Get("page") == "1" {
			ref := r.URL.Query().Get("sha")
			h, ok := history[ref]
			if !ok { // a head SHA: the history of the branch whose head it is
				for _, hist := range history {
					if hist[0].sha == ref {
						h = hist
					}
				}
			}
			for i, c := range h {
				out = append(out, map[string]any{"sha": c.sha, "parents": parentOf(h, i), "commit": map[string]any{
					"message": c.msg, "committer": map[string]any{"date": c.at}}})
			}
		}
		write(w, out)
	})
	return httptest.NewServer(mux)
}

func newTestService(t *testing.T) (*Service, time.Time) {
	now := time.Date(2026, 10, 6, 12, 0, 0, 0, time.UTC)
	srv := fakeGitea(t, now)
	t.Cleanup(srv.Close)
	s := NewService(func(context.Context) (Access, error) {
		return Access{Base: srv.URL, Org: "bifrost", User: "tok", Pass: "pw"}, nil
	})
	s.now = func() time.Time { return now }
	return s, now
}

func TestBuildGroupsThreadsAndLanding(t *testing.T) {
	s, _ := newTestService(t)
	resp := s.Build(context.Background(), 14)
	if resp.Reachability != "ok" || len(resp.Errors) != 0 {
		t.Fatalf("reach=%s errors=%v", resp.Reachability, resp.Errors)
	}
	if len(resp.Threads) != 4 {
		t.Fatalf("threads = %d, want s1, s2, the cloud session and the no-session bucket: %+v", len(resp.Threads), resp.Threads)
	}
	byID := map[string]Thread{}
	for _, th := range resp.Threads {
		byID[th.Session] = th
	}
	if resp.Threads[3].Session != "" {
		t.Fatalf("no-session bucket must sort last, got %q", resp.Threads[3].Session)
	}

	s1 := byID["local_s1"]
	// A on main; D is the same Change-Id re-landed (0.48.0 -> 0.50.0) so it is folded into A;
	// E landed inside squash B.
	if s1.CommitCount != 2 || s1.Landed != 2 {
		t.Fatalf("s1 = %d commits / %d landed: %+v", s1.CommitCount, s1.Landed, s1.Repos)
	}
	if s1.Link != "claude://claude.ai/epitaxy/local_s1" || strings.Join(s1.Transcripts, ",") != "t1,t2" {
		t.Fatalf("s1 link/transcripts = %q %v", s1.Link, s1.Transcripts)
	}
	for _, c := range s1.Repos[0].Commits {
		switch c.SHA {
		case "aaa":
			if c.Ref != "main" || !c.Landed || c.LandedSHA != "" || c.LandedBy != "sha" {
				t.Fatalf("A = %+v", c)
			}
		case "eee":
			if c.Ref != "lane-1" || !c.Landed || c.LandedSHA != "bbb" || c.LandedBy != "change_id" {
				t.Fatalf("E should land via squash bbb: %+v", c)
			}
		default:
			t.Fatalf("unexpected commit in s1: %+v", c)
		}
	}

	s2 := byID["local_s2"]
	if s2.CommitCount != 1 || s2.Landed != 0 || s2.Repos[0].Commits[0].Ref != "lane-2" {
		t.Fatalf("s2 = %+v", s2)
	}
	cloud := byID["https://claude.ai/code/session_x"]
	if cloud.Link != cloud.Session || cloud.CommitCount != 1 {
		t.Fatalf("cloud session = %+v", cloud)
	}
	if h := cloud.Repos[0].Commits[0]; !h.Landed || h.LandedBy != "subject" || h.LandedSHA != "ccc" {
		t.Fatalf("pre-trailer commit should land by subject: %+v", h)
	}
	none := byID[""]
	// G (Cursor), B (squash with its own Change-Id) and K (agentd, on its attempt's branch, with its task)
	if none.CommitCount != 3 || none.Link != "" {
		t.Fatalf("no-session bucket = %+v", none)
	}
	if k := none.Repos[0].Commits[0]; k.SHA != "kkk" || k.Task != task || k.Ref != lane || k.Landed {
		t.Fatalf("agentd commit = %+v", k)
	}

	cov := resp.Coverage[0]
	// main in window: A B C G (Old is outside); stale branch moved before the window; agentd's lane counts
	if cov.Repo != "r1" || cov.MainCommits != 4 || cov.WithSession != 1 || cov.WithChangeID != 3 ||
		cov.AgentNoLineage != 2 || cov.Branches != 4 {
		t.Fatalf("coverage = %+v", cov)
	}
}

func TestFilterByChangeIDAndSession(t *testing.T) {
	s, _ := newTestService(t)
	resp := s.Build(context.Background(), 14)

	got := filter(resp, "", cidZ, "")
	if len(got.Threads) != 1 || got.Threads[0].Session != "local_s2" || got.Threads[0].Landed != 0 {
		t.Fatalf("change_id filter = %+v", got.Threads)
	}
	got = filter(resp, "local_s1", "", "")
	if len(got.Threads) != 1 || got.Threads[0].CommitCount != 2 {
		t.Fatalf("session filter = %+v", got.Threads)
	}
	if len(resp.Threads) != 4 {
		t.Fatal("filter mutated the cached response")
	}
}

// T36: a commit agentd pushed carries its task; the lineage answers by task.
func TestFilterByTask(t *testing.T) {
	s, _ := newTestService(t)
	resp := s.Build(context.Background(), 14)
	before, _ := json.Marshal(resp)
	got := filter(resp, "", "", task)
	if len(got.Threads) != 1 || got.Threads[0].CommitCount != 1 || got.Threads[0].Repos[0].Commits[0].SHA != "kkk" {
		t.Fatalf("task filter = %+v", got.Threads)
	}
	if got = filter(resp, "", "", "t_01M4XW5Z7SC6YN6KEN3JXF8CFV"); len(got.Threads) != 0 {
		t.Fatalf("another task = %+v", got.Threads)
	}
	// with a session or a Change-Id the filters are an intersection
	if got = filter(resp, "local_s1", "", task); len(got.Threads) != 0 {
		t.Fatalf("task and another thread's session = %+v", got.Threads)
	}
	if got = filter(resp, "", cidK, task); len(got.Threads) != 1 || got.Threads[0].CommitCount != 1 {
		t.Fatalf("task and its own Change-Id = %+v", got.Threads)
	}
	if got = filter(resp, "", cidX, task); len(got.Threads) != 0 {
		t.Fatalf("task and another Change-Id = %+v", got.Threads)
	}
	// filtering left the response it was given as it was, deep down
	if after, _ := json.Marshal(resp); string(after) != string(before) {
		t.Fatal("filter changed the response it was given")
	}
	// a session, a Change-Id and a task together: every one must hold
	both := Response{Threads: []Thread{{Session: "local_s5", Repos: []RepoCommits{{Repo: "r1", Commits: []Commit{
		{SHA: "m1", Session: "local_s5", ChangeID: cidK, Task: task},
		{SHA: "m2", Session: "local_s5", ChangeID: cidX, Task: task},
		{SHA: "m3", Session: "local_s5", ChangeID: cidK},
	}}}}}}
	for _, c := range []struct {
		session, changeID, task, want string
	}{
		{"local_s5", "", task, "m1,m2"},
		{"local_s5", cidK, task, "m1"},
		{"local_s5", cidK, "", "m1,m3"},
		{"local_s6", cidK, task, ""},
	} {
		var shas []string
		for _, th := range filter(both, c.session, c.changeID, c.task).Threads {
			for _, rc := range th.Repos {
				for _, cm := range rc.Commits {
					shas = append(shas, cm.SHA)
				}
			}
		}
		if strings.Join(shas, ",") != c.want {
			t.Errorf("%s %s %s = %v, want %s", c.session, c.changeID, c.task, shas, c.want)
		}
	}
	// one handler, its cache read three times: the unfiltered answers match
	h := NewHandler(s)
	get := func(q string) []byte {
		rec := httptest.NewRecorder()
		h.HandleGet(rec, httptest.NewRequest(http.MethodGet, "/api/v1/lineage?days=14"+q, nil))
		return rec.Body.Bytes()
	}
	first := string(get(""))
	var body Response
	if err := json.Unmarshal(get("&task="+task), &body); err != nil || len(body.Threads) != 1 ||
		body.Threads[0].Repos[0].Commits[0].Task != task {
		t.Fatalf("GET ?task= = %+v (%v)", body.Threads, err)
	}
	if third := string(get("")); third != first {
		t.Fatal("a filtered read changed the cached answer")
	}
}

func TestBuildReportsAccessFailure(t *testing.T) {
	s := NewService(func(context.Context) (Access, error) {
		return Access{}, context.DeadlineExceeded
	})
	resp := s.Build(context.Background(), 0)
	if resp.Reachability != "fail" || resp.Days != defaultDays || len(resp.Errors) != 1 || resp.Threads == nil {
		t.Fatalf("resp = %+v", resp)
	}
}

func TestHandlerServesJSON(t *testing.T) {
	s, _ := newTestService(t)
	h := NewHandler(s)
	rec := httptest.NewRecorder()
	h.HandleGet(rec, httptest.NewRequest(http.MethodGet, "/api/v1/lineage?days=500&session=local_s2", nil))
	var resp Response
	if err := json.NewDecoder(rec.Body).Decode(&resp); err != nil {
		t.Fatal(err)
	}
	if resp.Days != maxDays || len(resp.Threads) != 1 || resp.Threads[0].Session != "local_s2" {
		t.Fatalf("resp = %+v", resp)
	}
}

func TestReachFromReleaseRecords(t *testing.T) {
	s, now := newTestService(t)
	day := func(d float64) time.Time { return now.Add(-time.Duration(d * 24 * float64(time.Hour))) }
	// default branch, newest first: aaa(1d) bbb(2d) ccc(3d) ggg(4d)
	s.WithReleases(func(context.Context) ([]Release, error) {
		return []Release{
			{Run: "stg-1", Lane: "app", Env: "stg", Deploys: true, At: day(2.5), Repos: map[string]string{"r1": "ccc"}},
			{Run: "stg-2", Lane: "app", Env: "stg", Deploys: true, At: day(0.5), Repos: map[string]string{"r1": "aaa"}},
			{Run: "prod-1", Lane: "app", Env: "prod", Deploys: true, At: day(0.2), Repos: map[string]string{"r1": "aaa"}},
			{Run: "old", Lane: "app", Env: "prod", Deploys: true, At: day(30), Repos: map[string]string{"r1": "outside-window"}},
			{Run: "img", Lane: "app", Env: "image", At: day(1.5), Repos: map[string]string{"other": "aaa"}},
		}, nil
	})
	resp := s.Build(context.Background(), 14)
	if resp.ReleasesError != "" || len(resp.Releases) != 3 {
		t.Fatalf("heads = %+v err=%q", resp.Releases, resp.ReleasesError)
	}
	reach := map[string]string{}
	var cloud Thread
	for _, th := range resp.Threads {
		if th.Session == "https://claude.ai/code/session_x" {
			cloud = th
		}
		for _, rc := range th.Repos {
			for _, c := range rc.Commits {
				var parts []string
				for _, r := range c.Reached {
					parts = append(parts, r.Env+":"+r.Run)
				}
				reach[c.SHA] = strings.Join(parts, ",")
			}
		}
	}
	// aaa is only in the later releases; eee landed inside squash bbb; hhh (by subject)
	// sits at ccc, which the first STG release already built; fff never landed.
	want := map[string]string{
		"aaa": "stg:stg-2,prod:prod-1",
		"eee": "stg:stg-2,prod:prod-1",
		"hhh": "stg:stg-1,prod:prod-1",
		"fff": "",
	}
	for sha, w := range want {
		if reach[sha] != w {
			t.Errorf("%s reached %q, want %q", sha, reach[sha], w)
		}
	}
	if cloud.Reached["app/stg"] != 1 || cloud.Reached["app/prod"] != 1 {
		t.Fatalf("thread counts = %+v", cloud.Reached)
	}
	// a filtered thread keeps its counters consistent
	if f := filter(resp, "", cidZ, ""); len(f.Threads) != 1 || len(f.Threads[0].Reached) != 0 {
		t.Fatalf("filtered = %+v", f.Threads)
	}
}

func TestReachWithoutRecordsStillServesLineage(t *testing.T) {
	s, _ := newTestService(t)
	s.WithReleases(func(context.Context) ([]Release, error) { return nil, context.DeadlineExceeded })
	resp := s.Build(context.Background(), 14)
	if resp.ReleasesError == "" || len(resp.Threads) != 4 || resp.Reachability != "ok" {
		t.Fatalf("resp = %+v", resp)
	}
}

// 事故 2026-12-05: Gitea timed out, the release read failed, every commit
// lost its Reached and the ledger read what was on PROD as not on PROD. A
// failed read after a good one keeps the last records.
func TestReachKeepsTheLastRecordsWhenAReadFails(t *testing.T) {
	s, now := newTestService(t)
	fail := false
	s.WithReleases(func(context.Context) ([]Release, error) {
		if fail {
			return nil, context.DeadlineExceeded
		}
		return []Release{{Run: "prod-1", Lane: "app", Env: "prod", Deploys: true, At: now.Add(-time.Hour), Repos: map[string]string{"r1": "aaa"}}}, nil
	})
	reachedAAA := func(resp Response) bool {
		for _, th := range resp.Threads {
			for _, rc := range th.Repos {
				for _, c := range rc.Commits {
					if c.SHA == "aaa" && len(c.Reached) > 0 {
						return true
					}
				}
			}
		}
		return false
	}
	// Positive control: the good read marks aaa reached.
	if resp := s.Build(context.Background(), 14); !reachedAAA(resp) {
		t.Fatal("aaa not reached on a good read")
	}
	fail = true
	resp := s.Build(context.Background(), 14)
	if resp.ReleasesError == "" || !reachedAAA(resp) || len(resp.Releases) != 1 {
		t.Fatalf("after a failed read: err=%q heads=%+v reached=%v", resp.ReleasesError, resp.Releases, reachedAAA(resp))
	}
}

func TestGraphLanesAndMarkers(t *testing.T) {
	s, now := newTestService(t)
	day := func(d float64) time.Time { return now.Add(-time.Duration(d * 24 * float64(time.Hour))) }
	s.WithReleases(func(context.Context) ([]Release, error) {
		return []Release{
			{Run: "stg-1", Lane: "app", Env: "stg", Deploys: true, At: day(2.5), Repos: map[string]string{"r1": "ccc"}},
			{Run: "prod-1", Lane: "app", Env: "prod", Deploys: true, At: day(0.2), Repos: map[string]string{"r1": "aaa"}},
			{Run: "old", Lane: "app", Env: "prod", Deploys: true, At: day(30), Repos: map[string]string{"r1": "outside-window"}},
		}, nil
	})
	resp := s.Build(context.Background(), 14)
	if len(resp.Graph) != 1 {
		t.Fatalf("graph = %+v", resp.Graph)
	}
	g := resp.Graph[0]
	var main []string
	for _, c := range g.Main {
		main = append(main, c.SHA)
	}
	// the whole default branch in the window, newest first, threaded or not
	if strings.Join(main, ",") != "aaa,bbb,ccc,ggg" {
		t.Fatalf("main = %v", main)
	}
	if !g.Main[2].Agent || g.Main[0].Agent || g.Main[0].Session != "local_s1" {
		t.Fatalf("node flags = %+v", g.Main)
	}
	// lane-1 (re-landed + squashed) and lane-3 (landed by subject) are leftovers; lane-2 and agentd's lane are open
	// lane-2 = F on top of A: it forked from aaa
	if len(g.Branches) != 2 || g.Branches[1].Name != "lane-2" || g.Branches[1].Commits[0].LandedBy != "" || g.Branches[1].ForkSHA != "aaa" {
		t.Fatalf("branches = %+v", g.Branches)
	}
	if b := g.Branches[0]; b.Name != lane || len(b.Commits) != 1 || b.Commits[0].Task != task {
		t.Fatalf("agentd's lane = %+v", b)
	}
	if len(g.Markers) != 2 || g.Markers[0].Run != "prod-1" || g.Markers[0].SHA != "aaa" || g.Markers[1].SHA != "ccc" {
		t.Fatalf("markers = %+v", g.Markers)
	}

	h := NewHandler(s)
	for q, want := range map[string]bool{"": false, "&graph=true": true} {
		rec := httptest.NewRecorder()
		h.HandleGet(rec, httptest.NewRequest(http.MethodGet, "/api/v1/lineage?days=14"+q, nil))
		var got Response
		if err := json.NewDecoder(rec.Body).Decode(&got); err != nil {
			t.Fatal(err)
		}
		if (len(got.Graph) > 0) != want {
			t.Fatalf("query %q: graph present = %v", q, len(got.Graph) > 0)
		}
	}
}

func TestTitlesManualWinsThenLatestTranscript(t *testing.T) {
	at := time.Date(2026, 10, 6, 12, 0, 0, 0, time.UTC)
	resp := Response{Threads: []Thread{
		{Session: "local_a", Transcripts: []string{"t1", "t2"}},
		{Session: "local_b", Transcripts: []string{"t3"}},
		{Session: "", Transcripts: []string{"t1"}},
	}}
	tt := ThreadTitles{
		Manual:     map[string]TitleAt{"local_b": {Title: "Hand set"}, "": {Title: "never"}},
		Transcript: map[string]TitleAt{"t1": {Title: "Old", At: at}, "t2": {Title: "New", At: at.Add(time.Hour)}, "t3": {Title: "Synced", At: at}},
	}
	got := name(resp, tt)
	if got.Threads[0].Title != "New" || got.Threads[0].TitleSource != "transcript" ||
		got.Threads[1].Title != "Hand set" || got.Threads[1].TitleSource != "manual" ||
		got.Threads[2].TitleSource != "transcript" {
		t.Fatalf("titles = %+v", got.Threads)
	}
	if resp.Threads[0].Title != "" {
		t.Fatal("name mutated the cached response")
	}
}

func TestSetTitleEndpoint(t *testing.T) {
	s, _ := newTestService(t)
	var gotSession, gotTitle string
	h := NewHandler(s).WithTitles(
		func(context.Context) (ThreadTitles, error) {
			return ThreadTitles{Manual: map[string]TitleAt{"local_s2": {Title: "Renamed"}}}, nil
		},
		func(_ context.Context, session, title string) error {
			gotSession, gotTitle = session, title
			return nil
		},
	)
	rec := httptest.NewRecorder()
	h.HandleSetTitle(rec, httptest.NewRequest(http.MethodPut, "/api/v1/lineage/thread-title",
		strings.NewReader(`{"session":"local_s2","title":"Renamed"}`)))
	if rec.Code != http.StatusOK || gotSession != "local_s2" || gotTitle != "Renamed" {
		t.Fatalf("put = %d %q %q", rec.Code, gotSession, gotTitle)
	}
	rec = httptest.NewRecorder()
	h.HandleGet(rec, httptest.NewRequest(http.MethodGet, "/api/v1/lineage?session=local_s2", nil))
	var resp Response
	_ = json.NewDecoder(rec.Body).Decode(&resp)
	if len(resp.Threads) != 1 || resp.Threads[0].Title != "Renamed" {
		t.Fatalf("get = %+v", resp.Threads)
	}
	rec = httptest.NewRecorder()
	h.HandleSetTitle(rec, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`not json`)))
	if rec.Code != http.StatusBadRequest {
		t.Fatalf("bad body = %d", rec.Code)
	}
}

func TestBranchesStatusAheadBehind(t *testing.T) {
	s, _ := newTestService(t)
	resp := s.Branches(context.Background())
	if resp.Reachability != "ok" || len(resp.Errors) != 0 {
		t.Fatalf("resp = %+v", resp)
	}
	by := map[string]BranchHealth{}
	for _, b := range resp.Branches {
		by[b.Branch] = b
	}
	// lane-2: F on top of A — one change that never landed, forked at the newest main commit
	if b := by["lane-2"]; b.Status != "open" || b.Ahead != 1 || b.Open != 1 || b.Behind != 0 || b.ForkSHA != "aaa" ||
		b.OldestOpenAt == nil || len(b.Threads) != 1 || b.Threads[0].Session != "local_s2" {
		t.Fatalf("lane-2 = %+v", b)
	}
	// lane-1: D re-landed as A (same Change-Id), E squashed into B — nothing open
	if b := by["lane-1"]; b.Status != "landed" || b.Ahead != 2 || b.Open != 0 {
		t.Fatalf("lane-1 = %+v", b)
	}
	// stale: its head is an old default-branch commit — merged, 4 main commits behind
	if b := by["stale"]; b.Status != "even" || b.Ahead != 0 || b.Behind != 4 || b.BehindIsFloor {
		t.Fatalf("stale = %+v", b)
	}
	// ancient: its head is older than the 60-day read and not on main — not measured, not "merged"
	if b := by["ancient"]; b.Status != "stale" || b.Ahead != 0 || b.Behind != 5 || !b.BehindIsFloor || len(b.Commits) != 0 {
		t.Fatalf("ancient = %+v", b)
	}
	var order []string
	for _, b := range resp.Branches {
		order = append(order, b.Status)
	}
	if b := by[lane]; b.Status != "open" || b.Open != 1 || len(b.Commits) != 1 || b.Commits[0].Task != task {
		t.Fatalf("agentd's lane = %+v", b)
	}
	if got := strings.Join(order, ","); got != "open,open,stale,landed,landed,even" {
		t.Fatalf("status order = %s", got)
	}
}

func TestReportTitleEndpoint(t *testing.T) {
	s, _ := newTestService(t)
	var got [2]string
	h := NewHandler(s).WithTitleReports(func(_ context.Context, transcript, title string) error {
		got = [2]string{transcript, title}
		return nil
	})
	rec := httptest.NewRecorder()
	h.HandleReportTitle(rec, httptest.NewRequest(http.MethodPut, "/api/v1/lineage/transcript-title",
		strings.NewReader(`{"transcript":"t1","title":"Code 代码- Refactor"}`)))
	if rec.Code != http.StatusOK || got != [2]string{"t1", "Code 代码- Refactor"} {
		t.Fatalf("put = %d %v", rec.Code, got)
	}
	rec = httptest.NewRecorder()
	NewHandler(s).HandleReportTitle(rec, httptest.NewRequest(http.MethodPut, "/", strings.NewReader(`{}`)))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("unconfigured = %d", rec.Code)
	}
}

// Origin: 2026-11-19, BifrostAPIHighLatency (platform-api P99 about 6 s): a
// request after the 5-minute cache expired waited for a cold build of every
// repository (13.9 s measured). A stale build is now served at once and
// rebuilt once in the background; one older than staleMax is still waited for.
func TestStaleLineageIsServedWhileOneRebuildRuns(t *testing.T) {
	s, _ := newTestService(t)
	h := NewHandler(s)
	old := Response{Days: 14, Reachability: "stale-marker"}
	h.cache[14] = cached{resp: old, at: time.Now().Add(-cacheTTL - time.Minute)}
	req := httptest.NewRequest(http.MethodGet, "/api/v1/lineage", nil)
	if got := h.get(req, 14, false); got.Reachability != "stale-marker" {
		t.Fatalf("stale build not served at once: %+v", got.Reachability)
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		h.mu.Lock()
		c := h.cache[14]
		h.mu.Unlock()
		if c.resp.Reachability != "stale-marker" {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("background rebuild never replaced the stale build")
		}
		time.Sleep(10 * time.Millisecond)
	}
	h.cache[14] = cached{resp: old, at: time.Now().Add(-staleMax - time.Minute)}
	if got := h.get(req, 14, false); got.Reachability == "stale-marker" {
		t.Fatal("a build older than staleMax was served instead of rebuilt")
	}
}

// 2026-12-03: the title caps answered 400, which the wall refusal record does
// not count, so lineage.title-report-cap and lineage.title-set-cap had no
// record behind their basis; an over-cap title now answers 413 and is marked.
func TestATitleOverTheCapIsRefused413AndMarked(t *testing.T) {
	s, _ := newTestService(t)
	tooLong := func(context.Context, string, string) error {
		return fmt.Errorf("%w: longer than 200 characters", threadtitles.ErrTitleTooLong)
	}
	h := NewHandler(s).WithTitleReports(tooLong).WithTitles(nil, tooLong)
	c := wallrefusal.NewCounter()
	r := chi.NewRouter()
	r.Use(wallrefusal.Middleware(c, func(*http.Request) string { return "operator" }))
	r.Put("/report", h.HandleReportTitle)
	r.Put("/set", h.HandleSetTitle)
	for _, path := range []string{"/report", "/set"} {
		rec := httptest.NewRecorder()
		r.ServeHTTP(rec, httptest.NewRequest(http.MethodPut, path, strings.NewReader(`{"transcript":"t1","session":"s1","title":"x"}`)))
		if rec.Code != http.StatusRequestEntityTooLarge {
			t.Errorf("%s: %d, want 413", path, rec.Code)
		}
	}
	got := map[string]string{}
	for _, row := range c.Drain() {
		got[row.Route] = row.Wall
	}
	want := map[string]string{"PUT /report": "lineage.title-report-cap", "PUT /set": "lineage.title-set-cap"}
	for route, wall := range want {
		if got[route] != wall {
			t.Errorf("%s counted under %q, want %q (all: %v)", route, got[route], wall, got)
		}
	}
}

// Origin STG 2026-12-05 00:23 CT: the first ledger read after a release waited
// 31.8 s on cold lineage builds and the UI engine gave up at 10 s. A cold
// window answers at once (not built) and builds in the background; once built
// it answers the commits (positive control).
func TestCachedCommitsDoesNotWaitForAColdBuild(t *testing.T) {
	s, _ := newTestService(t)
	h := NewHandler(s)
	if got, ok := h.CachedCommits(14); ok || got != nil {
		t.Fatalf("cold window = %d commits, ok %v; want not built", len(got), ok)
	}
	deadline := time.Now().Add(10 * time.Second)
	for {
		if _, ok := h.CachedCommits(14); ok {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the background build never filled the window")
		}
		time.Sleep(20 * time.Millisecond)
	}
	if got, _ := h.CachedCommits(14); len(got) != len(h.Commits(14)) {
		t.Fatal("a built window answers other commits than Commits")
	}
}

// Origin: PROD 2026-12-06 19:16 CT: a build made just after a restart, with a
// repository's main or the release records not read, was kept and the ledger
// counted the missing commits undelivered. Unread names what a build missed;
// the ledger reads the page not read while it says anything.
func TestUnreadNamesWhatABuildMissed(t *testing.T) {
	s, _ := newTestService(t)
	h := NewHandler(s)
	if got := h.Unread(90); got != "" {
		t.Fatalf("no build = %q", got)
	}
	if cov := collect(repoScan{repo: "p", mainFailed: true}, map[string]*threadAcc{}); !cov.MainUnread {
		t.Fatal("a failed main walk not marked")
	}
	h.cache[90] = cached{resp: Response{Coverage: []RepoCoverage{{Repo: "p", MainUnread: true}, {Repo: "q"}}, ReleasesError: "timeout"}, at: time.Now()}
	if got := h.Unread(90); got != "main of p not read; release records not read" {
		t.Fatalf("missed = %q", got)
	}
	// Control: a failed release read with records kept from before, and every
	// main read, misses nothing.
	h.cache[90] = cached{resp: Response{Coverage: []RepoCoverage{{Repo: "p"}}, ReleasesError: "timeout", Releases: []ReleaseHead{{}}}, at: time.Now()}
	if got := h.Unread(90); got != "" {
		t.Fatalf("whole = %q", got)
	}
}
