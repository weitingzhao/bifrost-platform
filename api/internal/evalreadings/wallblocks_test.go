package evalreadings

import (
	"context"
	"errors"
	"fmt"
	"strings"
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
		"land_refused|ci-red|local_seat-a|":        1,
		"land_refused|ci-not-green|unknown|":       1,
		"ci_red|test-api|local_seat-a|":            1,
		"ci_red|code-health|local_seat-a|":         1,
		"ci_red|unrecorded|unknown|":               1,
		"prod_refused|ci_strict|local_seat-a|gate": 1,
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
// and text matching none is "other". 2026-12-03 (3-4-verify-release-ci/I19):
// the label was the matched text, so blocks_as land_refused:ci-red never
// named the older runs ("no CI run of" 8, "CI of" 2 read law unknown); it is
// the admission id.
func TestRefusalWall(t *testing.T) {
	for text, want := range map[string]string{
		"refused: commit 0123 has no Change-Id trailer":                        "no-change-id",
		"refused: commit 0123 has its Change-Id outside the last paragraph":    "change-id-not-last",
		"refused: CI did not judge 0123":                                       "ci-not-on-main",
		"refused: no CI run of 0123 passed":                                    "ci-not-green",
		"refused: CI of 0123 failed":                                           "ci-red",
		"refused: could not read the pull request":                             "gitea-read-failed",
		"refused: a pull request for this branch exists but could not be read": "pull-request-unreadable",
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

// ownSlots gives a test the process's commit read slots of its own, n of
// them, for its run. Origin: 2026-12-05, after 0a8fa488 cut the slots to
// one, a read another test left waiting held the one slot and these tests
// read nothing ("0 of 60 read" in ci-full-da425055b065), and with one slot a
// slow read taken first starved the fast one TestSessionsOfBudget times.
func ownSlots(t *testing.T, n int) {
	old := commitReadSlots
	commitReadSlots = make(chan struct{}, n)
	t.Cleanup(func() { commitReadSlots = old })
}

// Origin: 2026-12-01, the readout's first call on a fresh PROD process read
// about 470 commit messages within the request and answered 502 (deadline
// exceeded). A slow read now leaves the commit unknown and unread in this
// readout, and the background read fills the cache for the next one.
func TestSessionsOfBudget(t *testing.T) {
	ownSlots(t, 2)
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
	ownSlots(t, 1)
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
	ownSlots(t, 1)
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

// 2026-12-05, the foundation line checking its own I30 against wall_blocks: of 21 red CI blocks at least 8 were
// one change counted twice, its ready commit and the copy the landing train rebased (a new sha, the same
// Change-Id). A change now counts once per kind and wall; a commit whose message is not read counts by its sha.
func TestWallBlocksCountAChangeOnce(t *testing.T) {
	ownSlots(t, 1)
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	day := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(time.Hour)
	ci := func(commit string) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-ci-platform", "kind": "ci", "repo": "bifrost-platform",
			"revision": commit, "run": "r-" + commit, "uid": "u-" + commit, "completed_at": ts(at), "result": "Failed"})
	}
	const ready, rebased, other, unread = "1111", "2222", "3333", "4444"
	runs := []eventlog.Row{ci(ready), ci(rebased), ci(other), ci(unread)}
	tasks := func(_, uid string) ([]string, error) {
		if uid == "u-"+other {
			return []string{"code-health"}, nil
		}
		return []string{"test-api"}, nil
	}
	const change = "I0123456789abcdef0123456789abcdef01234567"
	read := func(_ context.Context, _, sha string) (string, bool, error) {
		switch sha {
		case ready, rebased, other:
			return "subject\n\nClaude-Session: local_seat-a\nChange-Id: " + change, true, nil
		}
		return "", false, nil
	}
	got := map[string]float64{}
	for _, r := range wallBlockReadings(context.Background(), runs, nil, tasks, read, day) {
		got[r.Labels["wall"]+"|"+r.Labels["seat"]] = *r.Value
	}
	want := map[string]float64{"test-api|local_seat-a": 1, "code-health|local_seat-a": 1, "test-api|unknown": 1}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %v, want %v (all %v)", k, got[k], v, got)
		}
	}
}

// 2026-12-05, the foundation line's check: batch candidate a9e749ad (ci-platform-d9fzs, 12-03) went red on a change
// further down its stack, and the red was counted against the seat of the candidate's top commit. A red run of a
// batch candidate (pipeline_seen batch true, since 12-05 05:45 UTC) now counts under seat batch, by its sha.
func TestWallBlocksBatchCandidateNamesNoSeat(t *testing.T) {
	ownSlots(t, 1)
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	day := ClosedWindow(time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(time.Hour)
	ci := func(commit string, batch bool) eventlog.Row {
		return row("pipeline_seen", at, map[string]any{"pipeline": "bifrost-ci-platform", "kind": "ci", "repo": "bifrost-platform",
			"revision": commit, "run": "r-" + commit, "uid": "u-" + commit, "completed_at": ts(at), "result": "Failed", "batch": batch})
	}
	const tip, single = "5555", "6666"
	runs := []eventlog.Row{ci(tip, true), ci(single, false)}
	tasks := func(_, _ string) ([]string, error) { return []string{"test-api"}, nil }
	const change = "I0123456789abcdef0123456789abcdef01234567"
	read := func(_ context.Context, _, _ string) (string, bool, error) {
		return "subject\n\nClaude-Session: local_seat-a\nChange-Id: " + change, true, nil
	}
	got := map[string]float64{}
	for _, r := range wallBlockReadings(context.Background(), runs, nil, tasks, read, day) {
		got[r.Labels["seat"]] = *r.Value
	}
	if len(got) != 2 || got["batch"] != 1 || got["local_seat-a"] != 1 {
		t.Fatalf("got %v, want the candidate under batch and the single run under its seat", got)
	}
}

// Incident 2026-12-05 09:00 CT: a fresh process read thousands of commit messages, 8 a readout and three
// readouts at once, and with STG and PROD both starting held Gitea at 3.5 cores. Every readout of the process
// now shares cap(commitReadSlots) reads. Positive control: the reads all happen.
func TestCommitReadsShareOneCapInTheProcess(t *testing.T) {
	ownSlots(t, 1)
	var now, peak, total int
	var mu sync.Mutex
	read := func(ctx context.Context, repo, sha string) (string, bool, error) {
		mu.Lock()
		now++
		total++
		if now > peak {
			peak = now
		}
		mu.Unlock()
		time.Sleep(2 * time.Millisecond)
		mu.Lock()
		now--
		mu.Unlock()
		return "x\n\nClaude-Session: local_cap", true, nil
	}
	var wg sync.WaitGroup
	for r := 0; r < 3; r++ {
		commits := map[[2]string]bool{}
		for i := 0; i < 20; i++ {
			commits[[2]string{"cap-repo", "cap" + string(rune('a'+r)) + string(rune('a'+i))}] = true
		}
		wg.Add(1)
		go func() { defer wg.Done(); trailersOf(context.Background(), read, commits) }()
	}
	wg.Wait()
	deadline := time.Now().Add(2 * time.Second)
	for {
		mu.Lock()
		n := total
		mu.Unlock()
		if n == 60 || time.Now().After(deadline) {
			break
		}
		time.Sleep(5 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	if peak > cap(commitReadSlots) || total != 60 {
		t.Fatalf("peak %d reads at once (cap %d), %d of 60 read", peak, cap(commitReadSlots), total)
	}
}

// Origin: 2026-12-07, 8-6-station-brief's task m_01M97AE83T4ZE3QNDP4NTGZ0QJ
// (Owner's question which line is stuck where): wall_blocks' four kinds on
// the way to PROD by line, the role walls (refusal) left out, an unseated
// session under no_seat, a batch candidate under batch, and the rows adding
// up to the four kinds' total.
func TestLineWallBlocks(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC), 7)
	wb := func(kind, wall, seat string, n int) Reading {
		return Reading{Name: "wall_blocks", Labels: map[string]string{"kind": kind, "wall": wall, "seat": seat}, Value: count(n)}
	}
	walls := []Reading{
		wb("ci_red", "unit-test", "local_a", 3),
		wb("land_refused", "R-12", "local_a", 4),
		wb("prod_refused", "soak", "local_b", 1),
		wb("deliver_failed", "deliver/build", "local_z", 2),
		wb("ci_red", "unit-test", "batch", 5),
		wb("refusal", "foundation.any-role-required", "", 100),
	}
	src := ledgerSource{domainOf: func(s string) string { return map[string]string{"local_a": "metrics", "local_b": "ui"}[s] }}
	rs := src.lineWallBlockReadings(walls, day)
	got := map[string]Reading{}
	total := 0
	for _, r := range rs {
		got[r.Labels["line"]] = r
		total += int(*r.Value)
	}
	if len(rs) != 4 || total != 15 {
		t.Fatalf("rows: %+v", rs)
	}
	if r := got["metrics"]; *r.Value != 7 || r.Labels["top_wall"] != "R-12" || r.Labels["share"] != "0.467" {
		t.Fatalf("metrics: %+v", r.Labels)
	}
	if r := got["no_seat"]; *r.Value != 2 || r.Labels["top_wall"] != "deliver/build" {
		t.Fatalf("no_seat: %+v", r.Labels)
	}
	if r := got["batch"]; *r.Value != 5 {
		t.Fatalf("batch: %+v", r.Labels)
	}
}

// Origin: 2026-12-09, 11-station read line_unknown_share of the closed day 12-08 on PROD as 0.093, 0.58 after a
// release and 0.107: a commit not read yet, or whose read failed, counted as unknown. Neither gives a value now.
func TestUnreadCommitsGiveNoValue(t *testing.T) {
	ownSlots(t, 1)
	sessions.Range(func(k, _ any) bool { sessions.Delete(k); return true })
	day := ClosedWindow(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), 1)
	var runs []eventlog.Row
	for i := range 20 {
		sha := fmt.Sprintf("c%d", i)
		runs = append(runs, row("pipeline_seen", day.From.Add(time.Hour), map[string]any{"pipeline": landPipeline, "repo": "r", "revision": sha,
			"uid": sha, "completed_at": ts(day.From.Add(time.Hour)), "outcome": "refused", "refusal": "x", "refusal_id": "ci-red"}))
	}
	fails := true
	read := func(_ context.Context, _, sha string) (string, bool, error) {
		if sha == "c1" {
			return "", false, nil // not there: an answer
		}
		if fails && sha == "c2" {
			return "", false, errHistoryFilling
		}
		return "x\n\nClaude-Session: local_a\n", true, nil
	}
	src := ledgerSource{read: read, domainOf: func(string) string { return "plan" }}
	all := func() []Reading {
		walls := wallBlockReadings(context.Background(), runs, nil, nil, read, day)
		out := append(walls, src.lineWallBlockReadings(walls, day)...)
		return lineUnknownShares(append(out, src.lineCIReadings(context.Background(), runs, day)...), day)
	}
	names := map[string]bool{}
	for _, r := range all() {
		if r.Labels["reading"] != "" && r.Labels["reading"] != "line_ci_success_ratio" {
			continue
		}
		names[r.Name] = true
		if r.Status != StatusTooFew || r.Value != nil || !strings.Contains(r.Note, "1 commits are still being read") {
			t.Errorf("%s %v: %s %v %q", r.Name, r.Labels, r.Status, r.Value, r.Note)
		}
	}
	if len(names) != 4 {
		t.Fatalf("readings: %v", names)
	}
	fails = false
	for _, r := range all() {
		if r.Labels["reading"] == "line_ci_success_ratio" && (r.Value == nil || r.Status != StatusOK) {
			t.Fatalf("all read: %+v", r)
		}
		if r.Name == "wall_blocks" && r.Value == nil {
			t.Fatalf("all read: %+v", r)
		}
	}
}
