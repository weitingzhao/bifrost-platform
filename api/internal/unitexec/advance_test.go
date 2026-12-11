package unitexec

import (
	"context"
	"crypto/sha1" // #nosec G505 -- stands in for git's object ids in a test tree
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"sort"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/gitread"
	"github.com/weitingzhao/bifrost-platform/api/internal/evidenceread"
	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// fakeUnitCluster keeps what was created, as the cluster would return it.
type fakeUnitCluster struct {
	runs map[string]*TaskRun
	seq  int
}

func (f *fakeUnitCluster) List(_ context.Context, plan string) ([]TaskRun, error) {
	var out []TaskRun
	for _, tr := range f.runs {
		if plan == "" || tr.Metadata.Labels[LabelPlan] == plan {
			out = append(out, *tr)
		}
	}
	return out, nil
}

func (f *fakeUnitCluster) Create(_ context.Context, obj map[string]any) (bool, error) {
	raw, _ := json.Marshal(obj)
	var tr TaskRun
	if err := json.Unmarshal(raw, &tr); err != nil {
		return false, err
	}
	if _, ok := f.runs[tr.Metadata.Name]; ok {
		return false, nil
	}
	f.seq++
	now := time.Now()
	tr.Metadata.UID, tr.Metadata.CreationTimestamp = "uid-"+tr.Metadata.Name, &now
	f.runs[tr.Metadata.Name] = &tr
	return true, nil
}

// finish ends a run as the cluster ends one: the condition, and for a run
// that judged its content the results the template writes.
func (f *fakeUnitCluster) finish(t *testing.T, name, status, reason string, results map[string]string) {
	t.Helper()
	tr := f.runs[name]
	if tr == nil {
		t.Fatalf("no run %s among %d", name, len(f.runs))
	}
	raw, _ := json.Marshal(map[string]any{"conditions": []any{map[string]any{"type": "Succeeded", "status": status, "reason": reason, "message": reason}}})
	if err := json.Unmarshal(raw, &tr.Status); err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	tr.Status.CompletionTime = &now
	for name, value := range results {
		tr.Status.Results = append(tr.Status.Results, NameValue{Name: name, Value: value})
	}
}

const unitsManifest = `version: 1
modules:
  - name: api
    kind: go
    root: api
    tasks: {test: {per: package}}
  - name: repo
    root: .
    tasks: {check: {}}
`

func blobID(content string) string {
	return fmt.Sprintf("%x", sha1.Sum([]byte(fmt.Sprintf("blob %d\x00%s", len(content), content)))) // #nosec G401
}

// unitTestTrees serves every commit as one small repository, as unitplan
// reads a tree: the api module as a dispatchable one (an image and a template;
// the repository's own unit keeps none, as the real manifest's does today).
func unitTestTrees(t *testing.T) TreesFunc {
	t.Helper()
	return unitTestTreesWith(t, nil)
}

// unitTestTreesWith is unitTestTrees with more files in the repository.
func unitTestTreesWith(t *testing.T, extra map[string]string) TreesFunc {
	t.Helper()
	withImage := strings.Replace(unitsManifest, "    root: api\n", "    root: api\n    image: docker.io/library/golang:1.25-bookworm\n    template: bifrost-unit-run\n", 1)
	if withImage == unitsManifest {
		t.Fatal("the test manifest has no api module to give an image")
	}
	files := map[string]string{
		"bifrost.units.yaml": withImage,
		"api/go.mod":         "module example.com/m\n\ngo 1.25\n",
		"api/a/a.go":         "package a\n",
		"api/a/a_test.go":    "package a\n",
	}
	for p, body := range extra {
		files[p] = body
	}
	blobs, dirs := map[string]string{}, map[string][]string{}
	var entries []unitplan.Entry
	for p, body := range files {
		blobs[blobID(body)] = body
		entries = append(entries, unitplan.Entry{Path: p, ID: blobID(body)})
		for d := p; strings.Contains(d, "/"); {
			d = d[:strings.LastIndex(d, "/")]
			dirs[d] = append(dirs[d], p+"="+body)
		}
		dirs[""] = append(dirs[""], p+"="+body)
	}
	dirID := func(d string) string { sort.Strings(dirs[d]); return blobID("tree:" + strings.Join(dirs[d], "\n")) }
	for d := range dirs {
		if d != "" {
			entries = append(entries, unitplan.Entry{Path: d, Dir: true, ID: dirID(d)})
		}
	}
	rootID := dirID("") // once, so trees read at once share nothing they write
	return func(_ context.Context, repo, _ string) (*unitplan.Tree, error) {
		if repo != "r" {
			return nil, fmt.Errorf("no %s", repo)
		}
		return unitplan.NewTree(rootID, entries, func(id string) ([]byte, error) { return []byte(blobs[id]), nil })
	}
}

// unitPlan asks the plan route (evidenceread.PlanRoute) the way a request
// does and reads its answer: the plan of a commit with the ledger's word on
// each key.
func unitPlan(ctx context.Context, db eventlog.DB, trees TreesFunc, repo, commit string) (unitPlanAnswer, error) {
	route := evidenceread.PlanRoute{RepoOK: gitread.Name.MatchString, CommitOK: gitread.CommitID.MatchString,
		Sources: func() (evidenceread.PlanSources, bool) { return evidenceread.PlanSources{DB: db, Trees: trees}, true }}
	w := httptest.NewRecorder()
	route.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/?"+url.Values{"repo": {repo}, "commit": {commit}}.Encode(), nil).WithContext(ctx))
	var out unitPlanAnswer
	if w.Code != http.StatusOK {
		return out, fmt.Errorf("HTTP %d: %s", w.Code, w.Body.String())
	}
	return out, json.Unmarshal(w.Body.Bytes(), &out)
}

type unitPlanAnswer struct {
	ToRun  int            `json:"to_run"`
	Counts map[string]int `json:"counts"`
}

// A commit taken step by step: the task the ledger does not know is started
// once; the run the cluster lost is started once more; the retry's pass is
// recorded and becomes the ledger's verdict, after which nothing is left to
// run for that task. The task with no image is refused and said so.
func TestUnitsAdvanceAndReceive(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	commit := strings.Repeat("c", 40)
	trees := unitTestTrees(t)
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	cl := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	cfg := Config{Mode: "shadow", MaxRunning: 12, GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd"}

	off := cfg
	off.Mode = "off"
	if _, err := Advance(ctx, pool, trees, cl, off, "r", commit, "branch"); err == nil || len(cl.runs) != 0 {
		t.Fatalf("dispatch off started %d runs: %v", len(cl.runs), err)
	}

	first, err := Advance(ctx, pool, trees, cl, cfg, "r", commit, "branch")
	if err != nil {
		t.Fatal(err)
	}
	if first.Tasks != 2 || first.ToRun != 2 || len(first.Created) != 1 || len(first.Refused) != 1 || !strings.Contains(first.Refused[0], "repo check") {
		t.Fatalf("first step: %+v", first)
	}
	name := first.Created[0]
	if again, err := Advance(ctx, pool, trees, cl, cfg, "r", commit, "branch"); err != nil || len(again.Created) != 0 || again.Present != 1 || len(cl.runs) != 1 {
		t.Fatalf("the same step again: %+v %v", again, err)
	}

	recv := &Receiver{}
	advance := func(ctx context.Context, repo, commit, tier string) (bool, error) {
		out, err := Advance(ctx, pool, trees, cl, cfg, repo, commit, tier)
		return out.Deferred > 0, err
	}
	if recorded, written, err := recv.ReceiveUnits(ctx, pool, trees, cl, advance, time.Now()); err != nil || recorded != 0 || written != 0 {
		t.Fatalf("a run still going was recorded: %d %d %v", recorded, written, err)
	}

	// The cluster loses the run; the receiving pass records it and has the
	// commit advanced: the one retry starts.
	cl.finish(t, name, "False", "TaskRunImagePullFailed", nil)
	recorded, written, err := recv.ReceiveUnits(ctx, pool, trees, cl, advance, time.Now())
	if err != nil || recorded != 1 || written != 0 {
		t.Fatalf("after the lost run: %d %d %v", recorded, written, err)
	}
	retry := name + "-r2"
	if cl.runs[retry] == nil || len(cl.runs) != 2 {
		t.Fatalf("the retry was not started: %d runs", len(cl.runs))
	}

	// The retry passes.
	cl.finish(t, retry, "True", "Succeeded", map[string]string{"exit-code": "0", "duration-seconds": "3", "fail-class": "", "failed-tests": "",
		"tests": "1 " + strings.Repeat("a", 64) + " 1 0"})
	recorded, written, err = recv.ReceiveUnits(ctx, pool, trees, cl, advance, time.Now())
	if err != nil || recorded != 1 || written != 1 {
		t.Fatalf("after the pass: %d %d %v", recorded, written, err)
	}
	plan, err := unitPlan(ctx, pool, trees, "r", commit)
	if err != nil || plan.Counts[evidence.EvidenceGreen] != 1 || plan.ToRun != 1 {
		t.Fatalf("the ledger after the pass: %+v %v", plan.Counts, err)
	}
	if recorded, written, err = recv.ReceiveUnits(ctx, pool, trees, cl, advance, time.Now()); err != nil || recorded != 0 || written != 0 {
		t.Fatalf("the same runs seen again wrote %d %d: %v", recorded, written, err)
	}
	// While the commit's newest run is young the pass advances it (that is
	// how runs put off for want of room get started); once it is old, no more.
	calls := 0
	counting := func(ctx context.Context, repo, commit, tier string) (bool, error) {
		calls++
		return advance(ctx, repo, commit, tier)
	}
	if _, _, err = recv.ReceiveUnits(ctx, pool, trees, cl, counting, time.Now()); err != nil || calls != 1 || len(cl.runs) != 2 {
		t.Fatalf("a young commit: advanced %d times, %d runs, %v", calls, len(cl.runs), err)
	}
	if _, _, err = recv.ReceiveUnits(ctx, pool, trees, cl, counting, time.Now().Add(ContinueWindow+time.Minute)); err != nil || calls != 1 {
		t.Fatalf("an old commit was advanced: %d calls, %v", calls, err)
	}
	// A receiver that starts anew (a restart) sees the same runs and writes nothing.
	// It computes no plan for them either: the ledger already has their verdict
	// (PROD 2026-11-13: a plan a task after each restart made a pass take minutes).
	planReads := 0
	countingTrees := func(ctx context.Context, repo, commit string) (*unitplan.Tree, error) {
		planReads++
		return trees(ctx, repo, commit)
	}
	if recorded, written, err = (&Receiver{}).ReceiveUnits(ctx, pool, countingTrees, cl, nil, time.Now()); err != nil || recorded != 0 || written != 0 || planReads != 0 {
		t.Fatalf("after a restart the same runs wrote %d %d and read %d trees: %v", recorded, written, planReads, err)
	}
	last, err := Advance(ctx, pool, trees, cl, cfg, "r", commit, "branch")
	if err != nil || last.ToRun != 1 || len(last.Created) != 0 || len(cl.runs) != 2 {
		t.Fatalf("after the verdict: %+v %v", last, err)
	}
}

// A red run is the ledger's red, with the test's name; a run lost twice is
// left; and no more runs are started than MaxRunning.
func TestUnitsRedLostAndCapacity(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	cfg := Config{Mode: "on", MaxRunning: 12, GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd"}

	red := strings.Repeat("d", 40)
	trees := unitTestTrees(t)
	cl := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	step, err := Advance(ctx, pool, trees, cl, cfg, "r", red, "branch")
	if err != nil || len(step.Created) != 1 {
		t.Fatalf("%+v %v", step, err)
	}
	cl.finish(t, step.Created[0], "False", "Failed", map[string]string{"exit-code": "1", "fail-class": "test", "failed-tests": "example.com/m/a.TestA",
		"tests": "1 " + strings.Repeat("a", 64) + " 1 0"})
	recv := &Receiver{}
	if recorded, written, err := recv.ReceiveUnits(ctx, pool, trees, cl, nil, time.Now()); err != nil || recorded != 1 || written != 1 {
		t.Fatalf("the red run: %d %d %v", recorded, written, err)
	}
	plan, err := unitPlan(ctx, pool, trees, "r", red)
	if err != nil || plan.Counts[evidence.EvidenceRed] != 1 {
		t.Fatalf("the ledger after the red run: %+v %v", plan.Counts, err)
	}
	var statement string
	if err = pool.QueryRow(ctx, `SELECT statement::text FROM agentrt.evidence WHERE commit_sha = $1`, red).Scan(&statement); err != nil ||
		!strings.Contains(statement, "example.com/m/a.TestA") || !strings.Contains(statement, `"fail_class": "test"`) {
		t.Fatalf("the red row's statement: %s %v", statement, err)
	}
	if again, err := Advance(ctx, pool, trees, cl, cfg, "r", red, "branch"); err != nil || len(again.Created)+len(again.Retried) != 0 {
		t.Fatalf("red content was run again: %+v %v", again, err)
	}
	// 2026-12-09 PROD: a package red once by chance on 12-08 stayed red, and the
	// daily run reported it again each morning. The daily run asks for the red too.
	rerun := cfg
	rerun.RerunRed = true
	if again, err := Advance(ctx, pool, trees, &fakeUnitCluster{runs: map[string]*TaskRun{}}, rerun, "r", red, "nightly"); err != nil || len(again.Created) != 1 {
		t.Fatalf("RerunRed did not run the red task: %+v %v", again, err)
	}

	// Lost twice: nothing more is started, and it is said.
	lost := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	db2 := agentrttest.Migrated(t)
	pool2 := db2.Pool(t, db2.Runtime)
	step, _ = Advance(ctx, pool2, trees, lost, cfg, "r", red, "branch")
	lost.finish(t, step.Created[0], "False", "TaskRunImagePullFailed", nil)
	step2, _ := Advance(ctx, pool2, trees, lost, cfg, "r", red, "branch")
	if len(step2.Retried) != 1 {
		t.Fatalf("the retry: %+v", step2)
	}
	lost.finish(t, step2.Retried[0], "False", "TaskRunTimeout", nil)
	step3, err := Advance(ctx, pool2, trees, lost, cfg, "r", red, "branch")
	if err != nil || len(step3.Lost) != 1 || len(lost.runs) != 2 {
		t.Fatalf("lost twice: %+v %v", step3, err)
	}
	if recorded, written, err := (&Receiver{}).ReceiveUnits(ctx, pool2, trees, lost, nil, time.Now()); err != nil || recorded != 2 || written != 0 {
		t.Fatalf("two lost runs: %d %d %v", recorded, written, err)
	}

	// Capacity: another commit's run is going and MaxRunning is 1.
	full := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	db3 := agentrttest.Migrated(t)
	pool3 := db3.Pool(t, db3.Runtime)
	busy := cfg
	busy.MaxRunning = 1
	now := time.Now()
	going := TaskRun{}
	going.Metadata.Name, going.Metadata.CreationTimestamp = "unit-ffffffff-0", &now
	going.Metadata.Labels = map[string]string{LabelPlan: strings.Repeat("f", 16)}
	full.runs[going.Metadata.Name] = &going
	held, err := Advance(ctx, pool3, trees, full, busy, "r", red, "branch")
	if err != nil || held.Deferred != 1 || len(held.Created) != 0 || len(full.runs) != 1 {
		t.Fatalf("over capacity: %+v %v", held, err)
	}
}

// TD-573: two plans whose ids share 8 hex chars dispatched under one name.
// A run of the job's name that carries another plan's full id is not the
// job's run: the job is not counted present, and the clash is said.
func TestUnitRunNamedLikeAnotherPlansIsNotPresent(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	cfg := Config{Mode: "on", MaxRunning: 12, GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd"}
	trees := unitTestTrees(t)
	commit := strings.Repeat("e", 40)

	probe := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	first, err := Advance(ctx, pool, trees, probe, cfg, "r", commit, "branch")
	if err != nil || len(first.Created) != 1 {
		t.Fatalf("%+v %v", first, err)
	}
	other := *probe.runs[first.Created[0]]
	other.Metadata.Labels = map[string]string{LabelPlan: first.Plan[:8] + "00000000"}
	if other.Metadata.Labels[LabelPlan] == first.Plan {
		t.Fatal("the other plan's id is this plan's")
	}
	cl := &fakeUnitCluster{runs: map[string]*TaskRun{other.Metadata.Name: &other}}
	step, err := Advance(ctx, pool, trees, cl, cfg, "r", commit, "branch")
	if err != nil {
		t.Fatal(err)
	}
	if step.Present != 0 || len(step.Created) != 0 {
		t.Fatalf("another plan's run counted as this plan's: %+v", step)
	}
	clash := false
	for _, r := range step.Refused {
		clash = clash || strings.Contains(r, other.Metadata.Name)
	}
	if !clash {
		t.Fatalf("the clash is not said: %+v", step.Refused)
	}
}

// TD-571: a commit whose newest run was created more than ContinueWindow
// ago was never advanced again, so a task put off for want of room waited
// for someone to ask, and a run that timed out at 30 minutes got no retry.
func TestUnitsContinueBeyondTheWindow(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	cfg := Config{Mode: "on", MaxRunning: 1, GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd"}
	advanceWith := func(cl *fakeUnitCluster, trees TreesFunc) AdvanceFunc {
		return func(ctx context.Context, repo, commit, tier string) (bool, error) {
			out, err := Advance(ctx, pool, trees, cl, cfg, repo, commit, tier)
			return out.Deferred > 0, err
		}
	}
	at := func(cl *fakeUnitCluster, name string, created, completed time.Time) {
		cl.runs[name].Metadata.CreationTimestamp = &created
		if !completed.IsZero() {
			cl.runs[name].Status.CompletionTime = &completed
		}
	}
	t0 := time.Now()

	// Two tasks, room for one: the first runs 21 minutes; when it is done
	// the second starts without anyone asking.
	two := unitTestTreesWith(t, map[string]string{"api/b/b.go": "package b\n", "api/b/b_test.go": "package b\n"})
	cl := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	commit := strings.Repeat("a", 40)
	first, err := Advance(ctx, pool, two, cl, cfg, "r", commit, "branch")
	if err != nil || len(first.Created) != 1 || first.Deferred != 1 {
		t.Fatalf("t=0: %+v %v", first, err)
	}
	at(cl, first.Created[0], t0, time.Time{})
	recv := &Receiver{}
	if _, _, err = recv.ReceiveUnits(ctx, pool, two, cl, advanceWith(cl, two), t0.Add(10*time.Minute)); err != nil || len(cl.runs) != 1 {
		t.Fatalf("t=10m: %d runs, %v", len(cl.runs), err)
	}
	cl.finish(t, first.Created[0], "True", "Succeeded", map[string]string{"exit-code": "0", "duration-seconds": "1260", "fail-class": "", "failed-tests": "",
		"tests": "1 " + strings.Repeat("a", 64) + " 1 0"})
	at(cl, first.Created[0], t0, t0.Add(21*time.Minute))
	if _, _, err = recv.ReceiveUnits(ctx, pool, two, cl, advanceWith(cl, two), t0.Add(21*time.Minute+time.Second)); err != nil {
		t.Fatal(err)
	}
	if len(cl.runs) != 2 {
		t.Fatalf("t=21m: the second task was not started: %d runs", len(cl.runs))
	}

	// One task that times out at 30 minutes: the one retry starts. (Another
	// file, so its key is not the one the first case already passed.)
	one := unitTestTreesWith(t, map[string]string{"api/a/c.go": "package a\n"})
	lost := &fakeUnitCluster{runs: map[string]*TaskRun{}}
	commit = strings.Repeat("b", 40)
	step, err := Advance(ctx, pool, one, lost, cfg, "r", commit, "branch")
	if err != nil || len(step.Created) != 1 {
		t.Fatalf("t=0: %+v %v", step, err)
	}
	lost.finish(t, step.Created[0], "False", "TaskRunTimeout", nil)
	at(lost, step.Created[0], t0, t0.Add(30*time.Minute))
	if _, _, err = (&Receiver{}).ReceiveUnits(ctx, pool, one, lost, advanceWith(lost, one), t0.Add(30*time.Minute+time.Second)); err != nil {
		t.Fatal(err)
	}
	if lost.runs[step.Created[0]+"-r2"] == nil {
		t.Fatalf("t=30m: no attempt 2 among %d runs", len(lost.runs))
	}
}

// lockedUnitCluster is fakeUnitCluster safe for concurrent use; each List of
// all runs waits (up to a bound) until `meet` such Lists have begun, so two
// dispatchers read the cluster before either creates when nothing keeps them
// apart.
type lockedUnitCluster struct {
	mu     sync.Mutex
	inner  *fakeUnitCluster
	listed chan struct{}
	meet   int
}

func (c *lockedUnitCluster) List(ctx context.Context, plan string) ([]TaskRun, error) {
	if plan == "" {
		c.listed <- struct{}{}
		deadline := time.After(300 * time.Millisecond)
		for len(c.listed) < c.meet {
			select {
			case <-deadline:
				goto read
			case <-time.After(time.Millisecond):
			}
		}
	}
read:
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.inner.List(ctx, plan)
}

func (c *lockedUnitCluster) Create(ctx context.Context, obj map[string]any) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.inner.Create(ctx, obj)
}

// TD-570: two commits dispatched at once each counted the room as theirs:
// both read no run going and both created, past MaxRunning 1.
func TestConcurrentAdvancesHoldMaxRunning(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	cfg := Config{Mode: "on", MaxRunning: 1, GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd"}
	trees := unitTestTrees(t)
	cl := &lockedUnitCluster{inner: &fakeUnitCluster{runs: map[string]*TaskRun{}}, listed: make(chan struct{}, 8), meet: 2}
	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, commit := range []string{strings.Repeat("1", 40), strings.Repeat("2", 40)} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			_, errs[i] = Advance(ctx, pool, trees, cl, cfg, "r", commit, "branch")
		}()
	}
	wg.Wait()
	if errs[0] != nil || errs[1] != nil {
		t.Fatal(errs)
	}
	running := 0
	for _, tr := range cl.inner.runs {
		if !Finished(*tr) {
			running++
		}
	}
	if running > 1 {
		t.Fatalf("%d runs going under MaxRunning 1", running)
	}
}

func TestUnitDispatchConfigFromEnv(t *testing.T) {
	for _, tc := range []struct {
		mode, selector, max string
		wantMode            string
		wantSelector        int
		wantMax             int
	}{
		{"", "", "", "off", 0, 12},
		{"shadow", "bifrost.io/host-id=ubt-k3s-05", "20", "shadow", 1, 20},
		{" ON ", "", "", "on", 0, 12},
		{"yes", "a=b,c=d", "0", "off", 0, 12},
		{"on", "nokey", "many", "on", 0, 12},
	} {
		t.Setenv(DispatchEnv, tc.mode)
		t.Setenv(NodeSelectorEnv, tc.selector)
		t.Setenv(MaxRunningEnv, tc.max)
		got := ConfigFromEnv("cicd")
		if got.Mode != tc.wantMode || len(got.NodeSelector) != tc.wantSelector || got.MaxRunning != tc.wantMax || got.Namespace != "cicd" || got.GiteaBase == "" {
			t.Errorf("%q %q %q: %+v", tc.mode, tc.selector, tc.max, got)
		}
	}
}

// The route takes a repository and a full commit and nothing else, and says
// so before it reads anything.
func TestUnitEvidenceRequestRefusesWhatIsNotACommit(t *testing.T) {
	route := EvidenceRoute{RepoOK: gitread.Name.MatchString, CommitOK: gitread.CommitID.MatchString,
		Sources: func() (EvidenceSources, bool) { return EvidenceSources{}, false }}
	for _, body := range []string{``, `{"repo":"bifrost-platform","commit":"main"}`, `{"repo":"../x","commit":"` + strings.Repeat("a", 40) + `"}`, `{"repo":"r.git","commit":"` + strings.Repeat("a", 40) + `"}`} {
		w := httptest.NewRecorder()
		route.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/v1/units/evidence", strings.NewReader(body)))
		if w.Code != http.StatusBadRequest {
			t.Errorf("%q: %d", body, w.Code)
		}
	}
	w := httptest.NewRecorder()
	route.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/v1/units/evidence", strings.NewReader(`{"repo":"r","commit":"`+strings.Repeat("a", 40)+`"}`)))
	if w.Code != http.StatusServiceUnavailable {
		t.Errorf("a platform with no ledger answered %d", w.Code)
	}
}

// 2026-11-19: with the database nodes over their write limit and only slow disks
// left, the unit loop failed every pass and the controller alerted, though waiting
// is what it is meant to do. Positive control: a node gives a config and no error.
func TestNoNodeForTheUnitsIsAWait(t *testing.T) {
	place := func(hosts ...string) func(context.Context) ([]string, string, bool) {
		return func(context.Context) ([]string, string, bool) { return hosts, "all full", true }
	}
	if _, err := PlacedConfig(context.Background(), "cicd", "host", place()); !errors.Is(err, ErrNoNode) {
		t.Fatalf("no node: %v", err)
	}
	cfg, err := PlacedConfig(context.Background(), "cicd", "host", place("n", "o"))
	if err != nil || cfg.HostLabel != "host" || strings.Join(cfg.Hosts, " ") != "n o" || cfg.NodeSelector != nil {
		t.Fatalf("%v %+v", err, cfg)
	}
}
