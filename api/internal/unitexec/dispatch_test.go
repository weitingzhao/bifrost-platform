package unitexec

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

func testPlan() *unitplan.Plan {
	key := strings.Repeat("ab", 32)
	return &unitplan.Plan{
		Repo: "bifrost-platform", Commit: strings.Repeat("9e", 20), Tree: strings.Repeat("37", 20),
		Pins: []unitplan.PlanPin{{Repo: "bifrost-ui", Commit: strings.Repeat("c8", 20)}, {Repo: "bifrost-trade-infra", Commit: strings.Repeat("73", 20)}},
		Units: []unitplan.PlannedTask{{
			Unit: "api/internal/agentrt/store", Task: "test", Module: "api", Key: key, Shards: 8,
			Inputs: map[string]any{
				"template": "bifrost-unit-run-db", "db_roles": "agentrt_owner_dev+agent_reader",
				"image":  "docker.io/library/golang:1.25-bookworm@sha256:" + strings.Repeat("3b", 32),
				"script": map[string]any{"path": "scripts/ci/unit-go-test"},
			},
		}},
	}
}

func testJob() Job {
	p := testPlan()
	return Job{Plan: p, Task: p.Units[0], ShardIndex: 3, ShardTotal: 8, Attempt: 1, Seq: 7, Tier: "branch",
		GiteaBase: "http://gitea.cicd.svc.cluster.local:3000/bifrost", Namespace: "cicd",
		NodeSelector: map[string]string{"bifrost.io/host-id": "ubt-k3s-05"}}
}

// TD-573: two plans whose ids share 8 hex chars dispatched under one name.
// The commits below are the pair found for this repository, task and key;
// their plan ids differ only after the eighth character.
func TestRunNamesOfPlansSharingAPrefixDiffer(t *testing.T) {
	plan := func(commit string) *unitplan.Plan {
		return &unitplan.Plan{Repo: "r", Commit: commit,
			Units: []unitplan.PlannedTask{{Unit: "api/a", Task: "test", Key: strings.Repeat("a", 64)}}}
	}
	a, b := PlanID(plan("00000000000000000000000000000000000055a9")), PlanID(plan("0000000000000000000000000000000000017cd9"))
	if a != "e097de7a146eae7e" || b != "e097de7a119a019f" {
		t.Fatalf("the pair's plan ids are %s and %s", a, b)
	}
	if RunName(a, 0, 1) == RunName(b, 0, 1) {
		t.Errorf("both plans run as %s", RunName(a, 0, 1))
	}
	if long := RunName(a, 99999, 2); len(long) > 63 {
		t.Errorf("%s is longer than a name may be", long)
	}
}

// 2026-12-10: nine Node units on one node took more memory than they asked for and one was evicted.
func TestANodeUnitAsksForTheMemoryItTakes(t *testing.T) {
	job := testJob()
	job.Task.Inputs["image"] = "docker.io/library/node:20-slim@sha256:" + strings.Repeat("2c", 32)
	obj, err := TaskRunFor(job)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(obj["spec"].(map[string]any)["stepSpecs"])
	if want := `[{"computeResources":{"limits":{"memory":"4Gi"},"requests":{"cpu":"1","memory":"2Gi"}},"name":"run"}]`; string(raw) != want {
		t.Errorf("stepSpecs %s, want %s", raw, want)
	}
}

// 2026-12-10: nine parts of one unit, all pinned to one node, ran it out of memory while two stood idle.
func TestAUnitMayGoToAnyNodeThatFits(t *testing.T) {
	job := testJob()
	job.NodeSelector, job.HostLabel, job.Hosts = nil, "bifrost.io/host-id", []string{"a", "b"}
	obj, err := TaskRunFor(job)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := json.Marshal(obj["spec"].(map[string]any)["podTemplate"])
	if want := `{"affinity":{"nodeAffinity":{"requiredDuringSchedulingIgnoredDuringExecution":{"nodeSelectorTerms":[{"matchExpressions":[{"key":"bifrost.io/host-id","operator":"In","values":["a","b"]}]}]}}}}`; string(raw) != want {
		t.Errorf("podTemplate %s, want %s", raw, want)
	}
}

// What is dispatched is what Receive reads back: the run names its plan, its
// unit and its whole key, and passes only what the platform identity may.
func TestTaskRunForIsWhatReceiveReads(t *testing.T) {
	job := testJob()
	obj, err := TaskRunFor(job)
	if err != nil {
		t.Fatal(err)
	}
	meta, spec := obj["metadata"].(map[string]any), obj["spec"].(map[string]any)
	id := PlanID(job.Plan)
	if meta["name"] != "unit-"+id+"-7" || meta["namespace"] != "cicd" {
		t.Errorf("name %v in %v", meta["name"], meta["namespace"])
	}
	want := map[string]string{
		"repo-url": "http://gitea.cicd.svc.cluster.local:3000/bifrost/bifrost-platform.git", "revision": job.Plan.Commit,
		"extra-clones": "bifrost-trade-infra@" + strings.Repeat("73", 20) + "+bifrost-ui@" + strings.Repeat("c8", 20),
		"workdir":      "bifrost-platform/api/internal/agentrt/store", "command": "/unit/src/bifrost-platform/scripts/ci/unit-go-test",
		"shard-index": "3", "shard-total": "8", "unit": "api/internal/agentrt/store", "task": "test",
		"db-roles": "agentrt_owner_dev+agent_reader", "image": job.Task.Inputs["image"].(string),
		"plan-arg": "declared=", // the plan of this job declares no needs
	}
	got := map[string]string{}
	for _, p := range spec["params"].([]any) {
		got[p.(map[string]any)["name"].(string)] = p.(map[string]any)["value"].(string)
	}
	if len(got) != len(want) {
		t.Errorf("parameters %v", got)
	}
	for name, value := range want {
		if got[name] != value {
			t.Errorf("%s = %q, want %q", name, got[name], value)
		}
	}
	// The admission policy's own rules, as read from infra's 40-admission.yaml.
	if _, has := spec["serviceAccountName"]; has {
		t.Error("a platform TaskRun names no service account")
	}
	if _, has := spec["workspaces"]; has {
		t.Error("a unit TaskRun passes no workspace")
	}
	pod := spec["podTemplate"].(map[string]any)
	if len(pod) != 1 || pod["nodeSelector"].(map[string]any)["bifrost.io/host-id"] != "ubt-k3s-05" {
		t.Errorf("podTemplate %v", pod)
	}
	if spec["taskRef"].(map[string]any)["name"] != "bifrost-unit-run-db" || len(spec["taskRef"].(map[string]any)) != 1 {
		t.Errorf("taskRef %v", spec["taskRef"])
	}

	if _, has := spec["stepSpecs"]; has {
		t.Error("a Go unit asks for more than its template")
	}

	// Round trip: give the object the cluster's own fields of a finished run.
	raw, _ := json.Marshal(obj)
	var tr TaskRun
	if err = json.Unmarshal(raw, &tr); err != nil {
		t.Fatal(err)
	}
	tr.Metadata.UID = "uid-1"
	tr.Status.Conditions = append(tr.Status.Conditions, struct {
		Type    string `json:"type"`
		Status  string `json:"status"`
		Reason  string `json:"reason"`
		Message string `json:"message"`
	}{"Succeeded", "False", "TaskRunImagePullFailed", "no such image"})
	row, done, err := Receive(tr)
	if err != nil || !done {
		t.Fatalf("done %v, %v", done, err)
	}
	if row.Plan != id || row.Unit != "api/internal/agentrt/store" || row.InputKey != job.Task.Key || row.ShardIndex != 3 || row.ShardTotal != 8 ||
		row.CommitSHA != job.Plan.Commit || row.Attempt != 1 || row.Class != "infra" {
		t.Errorf("read back %+v", row)
	}
}

func TestTaskRunForNamesAndRefusals(t *testing.T) {
	job := testJob()
	job.Attempt = 2
	obj, _ := TaskRunFor(job)
	if name := obj["metadata"].(map[string]any)["name"].(string); !strings.HasSuffix(name, "-7-r2") {
		t.Errorf("the retry is named %s", name)
	}
	again := testPlan()
	if PlanID(again) != PlanID(job.Plan) {
		t.Error("the same plan has two names")
	}
	again.Units[0].Key = strings.Repeat("cd", 32)
	if PlanID(again) == PlanID(job.Plan) {
		t.Error("another key, the same plan name")
	}
	whole := testJob()
	whole.Task.Unit, whole.ShardIndex, whole.ShardTotal = "repo", 0, 1
	obj, err := TaskRunFor(whole)
	if err != nil {
		t.Fatal(err)
	}
	for _, p := range obj["spec"].(map[string]any)["params"].([]any) {
		if p.(map[string]any)["name"] == "workdir" && p.(map[string]any)["value"] != "bifrost-platform" {
			t.Errorf("the repository's own unit runs in %v", p.(map[string]any)["value"])
		}
	}
	for name, edit := range map[string]func(*Job){
		"no image":                func(j *Job) { j.Task.Inputs["image"] = "" },
		"no script":               func(j *Job) { delete(j.Task.Inputs, "script") },
		"a command with a space":  func(j *Job) { j.Task.Inputs["script"] = map[string]any{"path": "scripts/ci/unit go"} },
		"a part beyond the total": func(j *Job) { j.ShardIndex = 8 },
		"no namespace":            func(j *Job) { j.Namespace = "" },
		"a branch for a commit":   func(j *Job) { j.Plan.Commit = "main" },
		"a short key":             func(j *Job) { j.Task.Key = "abc" },
	} {
		j := testJob()
		edit(&j)
		if _, err := TaskRunFor(j); err == nil {
			t.Errorf("%s was dispatched", name)
		}
	}
}

// The unit's declaration goes to its task whole or not at all. Origin:
// 2026-11-14. unit-go-test holds a package's reads to its declaration (read
// and not declared is red, CI feedback 18); the cluster admits only a plain
// token of 256 characters from the platform, and a declaration cut to fit
// would be a shorter declaration than the unit's, which reads as "the tests
// read something undeclared" when they did not.
func TestDeclaredArg(t *testing.T) {
	ref := func(names ...string) []any {
		out := []any{}
		for _, n := range names {
			out = append(out, map[string]any{"ref": n, "tree": "x"})
		}
		return out
	}
	long := []string{}
	for i := 0; i < 20; i++ {
		long = append(long, fmt.Sprintf("api/internal/some/package%02d/testdata", i))
	}
	for name, tc := range map[string]struct {
		needs any
		want  string
	}{
		"no needs":                        {nil, "declared="},
		"paths and a pinned repository":   {ref("config", "bifrost-trade-infra:k8s/cicd/tekton/task-unit-run-db.yaml", "api/internal/x/testdata"), "declared=api/internal/x/testdata+bifrost-trade-infra:k8s/cicd/tekton/task-unit-run-db.yaml+config"},
		"everything":                      {ref("."), "declared=."},
		"longer than a parameter may be":  {ref(long...), "declared-unknown"},
		"a reference with the separator":  {ref("a+b"), "declared-unknown"},
		"a reference that is not a token": {ref("a b"), "declared-unknown"},
		"an entry without a reference":    {[]any{map[string]any{"tree": "x"}}, "declared-unknown"},
	} {
		if got := declaredArg(tc.needs); got != tc.want {
			t.Errorf("%s: %q, want %q", name, got, tc.want)
		}
	}
	job := testJob()
	job.Task.Inputs["needs"] = ref("config")
	obj, err := TaskRunFor(job)
	if err != nil {
		t.Fatal(err)
	}
	found := false
	for _, p := range obj["spec"].(map[string]any)["params"].([]any) {
		if m := p.(map[string]any); m["name"] == "plan-arg" {
			found = m["value"] == "declared=config"
		}
	}
	if !found {
		t.Errorf("the TaskRun does not carry the declaration: %v", obj["spec"].(map[string]any)["params"])
	}
}
