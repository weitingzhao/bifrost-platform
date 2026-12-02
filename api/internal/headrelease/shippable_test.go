package headrelease

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"

	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	dynfake "k8s.io/client-go/dynamic/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
)

// The shippable read's world: main is c…c, b…b is the commit before it and
// a…a (the commit asked about) the one before that.
var (
	shipA, shipB, shipC = strings.Repeat("a", 40), strings.Repeat("b", 40), strings.Repeat("c", 40)
	shipChangeID        = "I" + strings.Repeat("1", 40)
	shipRunsGVR         = schema.GroupVersionResource{Group: "tekton.dev", Version: "v1", Resource: "pipelineruns"}
	shipAt              = time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
)

// shipRun is a PipelineRun as the cluster keeps it; condition "" is a run
// with no verdict yet.
func shipRun(name, pipeline string, minute int, condition string, params map[string]string) *unstructured.Unstructured {
	u := headRun(name, pipeline, shipAt.Add(time.Duration(minute)*time.Minute), condition, params)
	u.SetNamespace("cicd")
	u.SetLabels(map[string]string{"tekton.dev/pipeline": pipeline})
	u.SetAPIVersion("tekton.dev/v1")
	u.SetKind("PipelineRun")
	return &u
}

func fullRun(rev string, minute int, condition string) *unstructured.Unstructured {
	return shipRun("ci-full-"+rev[:12]+"-20261202", "bifrost-ci-platform", minute, condition, map[string]string{"revision": rev, "uiRevision": "u"})
}

// stgRun is an STG delivery; stg-N ran with ui uN.
func stgRun(name, rev string, minute int, condition string) *unstructured.Unstructured {
	ui := "u" + name[strings.LastIndex(name, "-")+1:]
	return shipRun(name, "bifrost-deliver-platform", minute, condition, map[string]string{"revision": rev, "uiRevision": ui, "infraRevision": "i"})
}

// shipWorld lists the runs from a fake cluster, as the head-release world
// does from the cluster's list of one pipeline.
func shipWorld(t *testing.T, runs ...*unstructured.Unstructured) *Live {
	t.Helper()
	var objs []runtime.Object
	for _, r := range runs {
		objs = append(objs, r)
	}
	dyn := dynfake.NewSimpleDynamicClientWithCustomListKinds(runtime.NewScheme(), map[schema.GroupVersionResource]string{shipRunsGVR: "PipelineRunList"}, objs...)
	return NewLive(LiveDeps{Runs: func(ctx context.Context, pipeline string) ([]unstructured.Unstructured, error) {
		list, err := dyn.Resource(shipRunsGVR).Namespace("cicd").List(ctx, metav1.ListOptions{LabelSelector: "tekton.dev/pipeline=" + pipeline})
		if err != nil {
			return nil, err
		}
		return list.Items, nil
	}})
}

func commitsPath(sha, not string) string {
	q := url.Values{}
	for k, v := range map[string]string{"sha": sha, "not": not, "limit": "50", "page": "1", "stat": "false", "files": "false", "verification": "false"} {
		q.Set(k, v)
	}
	return "bifrost-platform/commits?" + q.Encode()
}

func logPath(sha string) string {
	q := url.Values{}
	for k, v := range map[string]string{"sha": sha, "limit": "50", "page": "1", "stat": "false", "files": "false", "verification": "false"} {
		q.Set(k, v)
	}
	return "bifrost-platform/commits?" + q.Encode()
}

func commitRow(sha, message string) string {
	m, _ := json.Marshal(message)
	return `{"sha":"` + sha + `","commit":{"message":` + string(m) + `,"committer":{"date":"2026-12-02T10:00:00Z"}}}`
}

// shipGitea is a fake Gitea: main is c, b and a are on it, z is not.
func shipGitea() map[string]string {
	return map[string]string{
		"bifrost-platform/branches/main": `{"commit":{"id":"` + shipC + `"}}`,
		"bifrost-platform/git/commits/aaaaaaa?stat=false&files=false&verification=false": `{"sha":"` + shipA + `"}`,
		commitsPath(shipA, shipC):                   `[]`,
		commitsPath(shipC, shipA):                   "[" + commitRow(shipC, "three") + "," + commitRow(shipB, "two") + "]",
		commitsPath(strings.Repeat("d", 40), shipC): "[" + commitRow(strings.Repeat("d", 40), "off main") + "]",
		logPath(shipC): "[" + commitRow(shipC, "three") + "," + commitRow(shipB, "two") + "," +
			commitRow(shipA, "one\n\nbody\n\nChange-Id: "+shipChangeID+"\nWork: unassigned") + "]",
	}
}

type policyCall struct {
	pipeline, revision, who string
	params                  map[string]string
}

func shipRoute(world *Live, gitea map[string]string, answer releasepolicy.CheckAnswer, asked *[]policyCall) ShippableRoute {
	return ShippableRoute{
		Now:   func() time.Time { return shipAt },
		World: func() *Live { return world },
		Get: func(_ context.Context, p string, _ int64) ([]byte, error) {
			if b, ok := gitea[p]; ok {
				return []byte(b), nil
			}
			return nil, errors.New("gitea: " + p + ": HTTP 404") // as gitread.Trees answers a missing path
		},
		Policy: func(_ context.Context, pipeline, revision, who string, params map[string]string) (releasepolicy.CheckAnswer, error) {
			if asked != nil {
				*asked = append(*asked, policyCall{pipeline, revision, who, params})
			}
			return answer, nil
		},
	}
}

func askShippable(t *testing.T, rt ShippableRoute, query string) (int, Shippable) {
	t.Helper()
	rec := httptest.NewRecorder()
	rt.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/delivery/shippable?"+query, nil))
	var out Shippable
	_ = json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

var covered = releasepolicy.CheckAnswer{Covered: true, NeedsApproval: true, Reasons: []string{}}

// shippable read: each stage is the first that does not pass, judged on the
// newest commit of main that holds the commit and has a full CI run.
func TestShippableStages(t *testing.T) {
	cases := []struct {
		name, query, stage, detail string
		runs                       []*unstructured.Unstructured
	}{
		// shippable read: a commit main does not hold waits on its landing.
		{"not on main", "commit=" + strings.Repeat("d", 40), StageNotOnMain, "is not on main", nil},
		// shippable read: no full CI of it or anything newer is a wait, not a refusal.
		{"no full CI", "commit=" + shipA, StageCIFullPending, "no full CI run", []*unstructured.Unstructured{
			stgRun("stg-1", shipA, 5, "True")}},
		// shippable read: the newest full CI holding it is running.
		{"full CI running", "commit=" + shipA, StageCIFullPending, "ci-full-bbbbbbbbbbbb-20261202 of bbbbbbbb is running", []*unstructured.Unstructured{
			fullRun(shipA, 1, "True"), fullRun(shipB, 2, "")}},
		// shippable read: the newest full CI holding it failed.
		{"full CI red", "commit=" + shipA, StageCIFullRed, "ci-full-bbbbbbbbbbbb-20261202 of bbbbbbbb failed", []*unstructured.Unstructured{
			fullRun(shipB, 2, "False")}},
		// shippable read: a green full CI with no STG delivery of that commit yet.
		{"no STG run", "commit=" + shipA, StageSTGPending, "no bifrost-deliver-platform run", []*unstructured.Unstructured{
			fullRun(shipB, 2, "True")}},
		// shippable read: the STG delivery of the green commit is under way.
		{"STG running", "commit=" + shipA, StageSTGPending, "STG delivery stg-2 of bbbbbbbb is running", []*unstructured.Unstructured{
			fullRun(shipB, 2, "True"), stgRun("stg-2", shipB, 3, "")}},
		// shippable read: the STG delivery of the green commit failed.
		{"STG red", "commit=" + shipA, StageSTGRed, "STG delivery stg-2 of bbbbbbbb failed", []*unstructured.Unstructured{
			fullRun(shipB, 2, "True"), stgRun("stg-2", shipB, 3, "False")}},
		// shippable read: a 7-character prefix is read as the full commit.
		{"prefix covered", "commit=aaaaaaa", StageShippable, "the policy covers bifrost-deliver-platform-prod at aaaaaaaa", []*unstructured.Unstructured{
			fullRun(shipA, 1, "True"), stgRun("stg-1", shipA, 2, "True")}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			code, out := askShippable(t, shipRoute(shipWorld(t, c.runs...), shipGitea(), covered, nil), "repo=bifrost-platform&"+c.query)
			if code != 200 || out.Stage != c.stage || !strings.Contains(out.Detail, c.detail) || !out.ReadAt.Equal(shipAt) {
				t.Fatalf("%d %+v", code, out)
			}
			if c.stage == StageShippable && (out.Commit != shipA || out.ShippableRevision != shipA || out.UIRevision != "u1" || out.Policy == nil || !out.Policy.Covered) {
				t.Errorf("shippable %+v", out)
			}
			if c.stage != StageShippable && out.Policy != nil {
				t.Errorf("policy asked before the STG delivery passed: %+v", out)
			}
		})
	}
}

// shippable read: a commit newer than the one asked for ships it, and the
// policy is asked about that commit with the ui its STG delivery ran.
func TestShippableRevisionIsTheNewest(t *testing.T) {
	var asked []policyCall
	world := shipWorld(t,
		fullRun(shipA, 1, "True"), stgRun("stg-1", shipA, 2, "True"),
		fullRun(shipB, 3, "True"), stgRun("stg-2", shipB, 4, "True"),
		fullRun(shipC, 5, "False"))
	code, out := askShippable(t, shipRoute(world, shipGitea(), covered, &asked), "repo=bifrost-platform&commit="+shipA+"&who=me-1")
	if code != 200 || out.Stage != StageShippable || out.ShippableRevision != shipB || out.UIRevision != "u2" || out.Commit != shipA {
		t.Fatalf("%d %+v", code, out)
	}
	if len(asked) != 1 || asked[0].pipeline != "bifrost-deliver-platform-prod" || asked[0].revision != shipB || asked[0].who != "me-1" ||
		asked[0].params["uiRevision"] != "u2" || len(asked[0].params) != 1 {
		t.Errorf("policy asked %+v", asked)
	}
}

// shippable read: when the release window is the policy's only reason the
// commit is shippable once the window is held; any other reason refuses it.
func TestShippablePolicyWindowOnly(t *testing.T) {
	world := shipWorld(t, fullRun(shipA, 1, "True"), stgRun("stg-1", shipA, 2, "True"))
	windowOnly := releasepolicy.CheckAnswer{NeedsApproval: true, Reasons: []string{"release window: no release window is open; hold one first: release.sh hold --what <repo>"}}
	code, out := askShippable(t, shipRoute(world, shipGitea(), windowOnly, nil), "repo=bifrost-platform&commit="+shipA)
	if code != 200 || out.Stage != StageShippable || out.Policy == nil || !out.Policy.WindowOnly || out.Policy.Covered || !out.Policy.NeedsApproval ||
		!strings.Contains(out.Detail, "once the release window is held") {
		t.Fatalf("window only %d %+v", code, out)
	}
	refused := releasepolicy.CheckAnswer{NeedsApproval: true, Reasons: []string{windowOnly.Reasons[0], "owner-only file changed: config/d10.yaml"}}
	code, out = askShippable(t, shipRoute(world, shipGitea(), refused, nil), "repo=bifrost-platform&commit="+shipA)
	if code != 200 || out.Stage != StagePolicyRefused || out.Policy == nil || out.Policy.WindowOnly || len(out.Policy.Reasons) != 2 ||
		!strings.Contains(out.Detail, "owner-only file changed") {
		t.Fatalf("refused %d %+v", code, out)
	}
}

// shippable read: a Change-Id is the commit of main that carries it; one
// main does not carry is not on main, with no commit.
func TestShippableChangeID(t *testing.T) {
	world := shipWorld(t, fullRun(shipA, 1, "True"), stgRun("stg-1", shipA, 2, "True"))
	code, out := askShippable(t, shipRoute(world, shipGitea(), covered, nil), "repo=bifrost-platform&change_id="+shipChangeID)
	if code != 200 || out.Commit != shipA || out.ChangeID != shipChangeID || out.Stage != StageShippable || out.ShippableRevision != shipA {
		t.Fatalf("%d %+v", code, out)
	}
	other := "I" + strings.Repeat("2", 40)
	code, out = askShippable(t, shipRoute(world, shipGitea(), covered, nil), "repo=bifrost-platform&change_id="+other)
	if code != 200 || out.Stage != StageNotOnMain || out.Commit != "" || !strings.Contains(out.Detail, other) {
		t.Fatalf("absent %d %+v", code, out)
	}
}

// shippable read: what was not read is unknown with the reason, never a
// guess at a stage.
func TestShippableUnreadIsUnknown(t *testing.T) {
	world := shipWorld(t, fullRun(shipA, 1, "True"), stgRun("stg-1", shipA, 2, "True"))
	noMain := shipGitea()
	delete(noMain, "bifrost-platform/branches/main")
	if _, out := askShippable(t, shipRoute(world, noMain, covered, nil), "repo=bifrost-platform&commit="+shipA); out.Stage != StageUnknown || !strings.Contains(out.Detail, "main of bifrost-platform was not read") {
		t.Errorf("gitea down: %+v", out)
	}
	broken := NewLive(LiveDeps{Runs: func(context.Context, string) ([]unstructured.Unstructured, error) {
		return nil, errors.New("the cluster refused")
	}})
	if _, out := askShippable(t, shipRoute(broken, shipGitea(), covered, nil), "repo=bifrost-platform&commit="+shipA); out.Stage != StageUnknown || !strings.Contains(out.Detail, "the cluster refused") {
		t.Errorf("cluster down: %+v", out)
	}
	rt := shipRoute(world, shipGitea(), covered, nil)
	rt.Policy = func(context.Context, string, string, string, map[string]string) (releasepolicy.CheckAnswer, error) {
		return releasepolicy.CheckAnswer{}, errors.New("engine not loaded")
	}
	if _, out := askShippable(t, rt, "repo=bifrost-platform&commit="+shipA); out.Stage != StageUnknown || out.Policy != nil || !strings.Contains(out.Detail, "engine not loaded") {
		t.Errorf("policy unread: %+v", out)
	}
	rt.World = func() *Live { return nil }
	if code, out := askShippable(t, rt, "repo=bifrost-platform&commit="+shipA); code != 200 || out.Stage != StageUnknown {
		t.Errorf("no world: %d %+v", code, out)
	}
}

// shippable read: only the platform is answered for, and exactly one of
// commit or change_id names what is asked.
func TestShippableRequest(t *testing.T) {
	rt := shipRoute(shipWorld(t), shipGitea(), covered, nil)
	for _, bad := range []string{
		"repo=bifrost-trade-api&commit=" + shipA,
		"commit=" + shipA,
		"repo=bifrost-platform",
		"repo=bifrost-platform&commit=" + shipA + "&change_id=" + shipChangeID,
		"repo=bifrost-platform&commit=abc",
		"repo=bifrost-platform&change_id=I123",
	} {
		if code, _ := askShippable(t, rt, bad); code != 400 {
			t.Errorf("%q: %d", bad, code)
		}
	}
}

// shippable read: a commit PROD already holds is answered as on PROD with
// what PROD runs, before anything else (comm line's PROD test, 2026-12-02:
// 0804f828, on PROD since 11:17, was answered policy_refused).
func TestShippableOnProd(t *testing.T) {
	world := shipWorld(t, fullRun(shipB, 2, "False"),
		shipRun("prod-1", "bifrost-deliver-platform-prod", 4, "True", map[string]string{"revision": shipB}))
	_, out := askShippable(t, shipRoute(world, shipGitea(), covered, nil), "repo=bifrost-platform&commit="+shipA)
	if out.Stage != StageOnProd || out.ProdRevision != shipB || out.Policy != nil || !strings.Contains(out.Detail, "prod-1") {
		t.Fatalf("%+v", out)
	}
	// Positive control: a PROD run that failed holds nothing.
	world = shipWorld(t, fullRun(shipB, 2, "False"),
		shipRun("prod-1", "bifrost-deliver-platform-prod", 4, "False", map[string]string{"revision": shipB}))
	if _, out := askShippable(t, shipRoute(world, shipGitea(), covered, nil), "repo=bifrost-platform&commit="+shipA); out.Stage != StageCIFullRed {
		t.Fatalf("failed PROD run counted: %+v", out)
	}
}

// shippable read: a commit Gitea does not have is not_found, not unknown,
// which a waiter would retry until it timed out (comm line's PROD test,
// 2026-12-02: a never-pushed sha was answered unknown).
func TestShippableNotFound(t *testing.T) {
	world := shipWorld(t)
	for _, q := range []string{"commit=0123abc", "commit=" + strings.Repeat("e", 40)} {
		if _, out := askShippable(t, shipRoute(world, shipGitea(), covered, nil), "repo=bifrost-platform&"+q); out.Stage != StageNotFound {
			t.Errorf("%s: %+v", q, out)
		}
	}
}
