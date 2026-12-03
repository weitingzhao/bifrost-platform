package evalreadings

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-01, LAW-9 二 asks which walls stopped which seat how often
// and the CI-side kinds had no reading. One window holds: two land refusals
// (one CI-of, one rebase conflict) without refusal_id and one with it, a CI run red on two tasks and its rerun
// red on one of them again (counted once per commit and task), a PROD
// judgement held on soaked and ci_strict and judged again (once per commit and
// condition), a differs_from_prod hold (not counted), a run outside the window,
// and a commit whose message names no session (seat unknown).
func TestWallBlocks(t *testing.T) {
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	day := ClosedWindow(time.Date(2026, 12, 1, 12, 0, 0, 0, time.UTC), 1)
	h := func(n int) time.Time { return day.From.Add(time.Duration(n) * time.Hour) }
	const cA, cB, cC, cP = "aaaa", "bbbb", "cccc", "pppp"
	land := func(commit, refusal string, at time.Time) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-land", "kind": "other", "repo": "bifrost-platform",
			"revision": commit, "refusal": refusal, "completed_at": ts(at), "result": "Failed"})
	}
	ci := func(commit, run string, at time.Time) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-ci-platform", "kind": "ci", "repo": "bifrost-platform",
			"revision": commit, "run": run, "uid": "u-" + run, "completed_at": ts(at), "result": "Failed"})
	}
	runs := []eventlog.Row{
		land(cA, "refused: CI of 27cb629cd20b82d50eefc96fd5c620d6a37766ce failed (ci-platform-2kzgn); fix it and push ready/ again", h(1)),
		land(cB, "refused: the branch is behind main and Gitea could not rebase it (409 rebase failed because of conflict).", h(2)),
		land(cA, "refused: CI of x failed", day.From.Add(-time.Hour)), // before the window
		withID(land(cC, "refused: no CI run of cccc that counts succeeded", h(2)), "ci-not-green"),
		ci(cA, "ci-1", h(1)),
		ci(cA, "ci-2", h(3)), // rerun of the same commit
		ci(cC, "ci-3", h(4)),
	}
	tasks := func(_, uid string) ([]string, error) {
		switch uid {
		case "u-ci-1":
			return []string{"test-api", "code-health"}, nil
		case "u-ci-2":
			return []string{"test-api"}, nil
		}
		return nil, errors.New("no row")
	}
	judged := func(at time.Time, to string, failing ...string) eventlog.Row {
		f := make([]any, len(failing))
		for i, x := range failing {
			f[i] = x
		}
		return row("prod_release_judged", at, map[string]any{"result": "wait",
			"record": map[string]any{"at": ts(at), "to": to, "failing": f, "would_release": false}})
	}
	prod := []eventlog.Row{
		judged(h(5), cP, "soaked", "ci_strict"),
		judged(h(6), cP, "ci_strict"),
		judged(h(7), cA, "differs_from_prod"),
	}
	read := func(_ context.Context, _, sha string) (string, bool, error) {
		switch sha {
		case cA, cP:
			return "subject\n\nbody\n\nClaude-Session: local_seat-a\nChange-Id: I1", true, nil
		case cB:
			return "no trailers", true, nil
		}
		return "", false, nil
	}
	got := map[string]float64{}
	for _, r := range wallBlockReadings(context.Background(), runs, prod, tasks, read, day) {
		if r.Definition.Version != WallBlocksDefinitionVersion {
			t.Fatalf("version %q", r.Definition.Version)
		}
		got[r.Labels["kind"]+"|"+r.Labels["wall"]+"|"+r.Labels["seat"]+"|"+r.Labels["class"]] = *r.Value
	}
	want := map[string]float64{
		"land_refused|CI of|local_seat-a|":                                              1,
		"land_refused|the branch is behind main and Gitea could not rebase it|unknown|": 1,
		"land_refused|ci-not-green|unknown|":                                            1,
		"ci_red|test-api|local_seat-a|":                                                 1,
		"ci_red|code-health|local_seat-a|":                                              1,
		"ci_red|unrecorded|unknown|":                                                    1,
		"prod_refused|soaked|local_seat-a|wait":                                         1,
		"prod_refused|ci_strict|local_seat-a|gate":                                      1,
	}
	if len(got) != len(want) {
		t.Fatalf("got %v\nwant %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %v, want %v (all %v)", k, got[k], v, got)
		}
	}
	none := wallBlockReadings(context.Background(), nil, nil, nil, nil, day)
	if len(none) != 1 || none[0].Value == nil || *none[0].Value != 0 {
		t.Fatalf("no block is a measured zero: %+v", none)
	}
}

// Origin: 2026-12-01, the land refusals are matched by the admission
// prefixes; a %s part matches any text between, the longest match wins,
// and text matching none is "other".
func TestRefusalWall(t *testing.T) {
	for text, want := range map[string]string{
		"refused: commit 0123 has no Change-Id trailer":                        "commit … has no Change-Id trailer",
		"refused: commit 0123 has its Change-Id outside the last paragraph":    "commit … has its Change-Id outside the last paragraph",
		"refused: CI did not judge 0123":                                       "CI did not judge",
		"refused: could not read the pull request":                             "could not",
		"refused: a pull request for this branch exists but could not be read": "a pull request for this branch exists but could not be read",
		"something else": "other",
	} {
		if got := refusalWall(text); got != want {
			t.Errorf("refusalWall(%q) = %q, want %q", text, got, want)
		}
	}
}

// withID gives a landing run the refusal_id pipeline_seen carries from
// 2026-12-01 on; the wall is that id, not the prefix match.
func withID(r eventlog.Row, id string) eventlog.Row {
	r.Body["refusal_id"] = id
	return r
}

// Origin: 2026-12-01, the readout's first call on a fresh PROD process read
// about 470 commit messages within the request and answered 502 (deadline
// exceeded). A slow read now leaves the commit unknown and unread in this
// readout, and the background read fills the cache for the next one.
func TestSessionsOfBudget(t *testing.T) {
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	old := sessionReadBudget
	sessionReadBudget = 20 * time.Millisecond
	defer func() { sessionReadBudget = old }()
	release := make(chan struct{})
	read := func(_ context.Context, _, sha string) (string, bool, error) {
		if sha == "slow" {
			<-release
		}
		return "x\n\nClaude-Session: local_" + sha + "\n", true, nil
	}
	commits := map[[2]string]bool{{"r", "fast"}: true, {"r", "slow"}: true}
	got, unread := sessionsOf(context.Background(), read, commits)
	if unread != 1 || got[[2]string{"r", "slow"}] != seatUnknown || got[[2]string{"r", "fast"}] != "local_fast" {
		t.Fatalf("first readout: %v unread %d", got, unread)
	}
	close(release)
	deadline := time.Now().Add(2 * time.Second)
	for {
		if _, ok := sessions.Load("r@slow"); ok || time.Now().After(deadline) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	got, unread = sessionsOf(context.Background(), read, commits)
	if unread != 0 || got[[2]string{"r", "slow"}] != "local_slow" {
		t.Fatalf("next readout: %v unread %d", got, unread)
	}
}

// Origin: 2026-12-01, line_ci_success_ratio and the lane readings each
// waited the 5-second budget on a cold cache and the readout answered 502
// (plan: deadline exceeded). Under one readout's deadline the second wait
// does not start a new budget.
func TestSessionsShareOneDeadline(t *testing.T) {
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	block := make(chan struct{})
	defer close(block)
	read := func(context.Context, string, string) (string, bool, error) { <-block; return "", false, nil }
	ctx := withSessionDeadline(context.Background(), time.Now().Add(50*time.Millisecond))
	start := time.Now()
	_, u1 := trailersOf(ctx, read, map[[2]string]bool{{"r", "a"}: true})
	_, u2 := trailersOf(ctx, read, map[[2]string]bool{{"r", "b"}: true})
	if took := time.Since(start); took > 300*time.Millisecond || u1 != 1 || u2 != 1 {
		t.Fatalf("two waits took %s (unread %d, %d)", took, u1, u2)
	}
}

// Origin: PROD 2026-12-02 22:37Z, the first readout after a release: 1933 commits unread in 0.65 s. A compare computes
// two windows at once; the second skipped every commit the first was reading, finished at once and counted them
// unread without waiting its budget. It now waits for the other read and takes its result.
func TestTwoReadoutsShareACommitRead(t *testing.T) {
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	release := make(chan struct{})
	reads := 0
	var mu sync.Mutex
	read := func(context.Context, string, string) (string, bool, error) {
		mu.Lock()
		reads++
		mu.Unlock()
		<-release
		return "subject\n\nClaude-Session: local_shared\n", true, nil
	}
	ctx := withSessionDeadline(context.Background(), time.Now().Add(2*time.Second))
	commits := map[[2]string]bool{{"r", "shared"}: true}
	type res struct {
		out    map[[2]string]commitTrailers
		unread int
	}
	first := make(chan res, 1)
	go func() { o, u := trailersOf(ctx, read, commits); first <- res{o, u} }()
	for {
		if _, busy := sessionReading.Load("r@shared"); busy {
			break
		}
		time.Sleep(time.Millisecond)
	}
	second := make(chan res, 1)
	go func() { o, u := trailersOf(ctx, read, commits); second <- res{o, u} }()
	time.Sleep(50 * time.Millisecond)
	close(release)
	for _, ch := range []chan res{first, second} {
		r := <-ch
		if r.unread != 0 || r.out[[2]string{"r", "shared"}].Session != "local_shared" {
			t.Fatalf("a readout lost the shared read: unread %d, %+v", r.unread, r.out)
		}
	}
	if reads != 1 {
		t.Fatalf("the commit was read %d times, want once", reads)
	}
}
