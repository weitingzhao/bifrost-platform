package unitexec

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// The dispatching half: one planned task, or one part of it, as the TaskRun
// the platform creates. Nothing here talks to the cluster; the caller creates
// what TaskRunFor returns.
//
// A TaskRun the platform creates may carry only plain-token parameters (the
// admission policy bifrost-platform-taskrun in infra's platform-rbac: letters,
// digits and ._/:@+=- , at most 256, no leading dash). So what runs is a
// script of the tenant's repository, named by its path, and a job whose
// values would be refused is refused here, before the cluster is asked.

// More labels a unit TaskRun carries (see receive.go for the rest).
const (
	LabelTier      = "bifrost.io/ci-tier"
	LabelPurpose   = "bifrost.io/purpose"
	purposeCIUnit  = "ci-unit"
	sourceRoot     = "/unit/src"
	defaultTimeout = "30m0s"
	nodeUnitMemory = "2Gi"
)

// Job is one TaskRun to create.
type Job struct {
	Plan *unitplan.Plan
	Task unitplan.PlannedTask
	// Part ShardIndex of ShardTotal of the task's tests; 0 of 1 is all of it.
	ShardIndex, ShardTotal int
	// Attempt is 1, or 2 for the one retry of a run the cluster lost.
	Attempt int
	// Seq numbers the plan's jobs; with the plan it names the TaskRun.
	Seq int
	// Tier is the ci-tier label: branch, merge or nightly.
	Tier string
	// GiteaBase is the clone URL's prefix: http://gitea.../<org>
	GiteaBase string
	// NodeSelector places the pod; empty leaves it to the scheduler.
	NodeSelector map[string]string
	// Hosts are the values of the node label HostLabel the pod may go to, the
	// scheduler choosing among them; none asks nothing.
	HostLabel string
	Hosts     []string
	Namespace string
}

var plainToken = regexp.MustCompile(`^([\p{L}\p{N}._/:@+=][\p{L}\p{N}._/:@+=-]{0,255})?$`)

// PlanID names a plan: the same repository, commit and keys give the same
// name, so a plan computed twice is one plan.
func PlanID(p *unitplan.Plan) string {
	keys := make([]string, 0, len(p.Units))
	for _, u := range p.Units {
		keys = append(keys, u.Unit+"\x00"+u.Task+"\x00"+u.Key)
	}
	sort.Strings(keys)
	sum := sha256.Sum256([]byte(p.Repo + "\n" + p.Commit + "\n" + strings.Join(keys, "\n")))
	return hex.EncodeToString(sum[:])[:16]
}

// RunName is the TaskRun's name: the plan, the job's number, and r2 on the
// retry. Never a clock: two jobs of one second must not meet. The whole
// 16-character plan id goes in (TD-573: eight characters let two plans meet
// under one name); unit-<16>-<seq>-r2 stays far below the 63 a name may be.
func RunName(planID string, seq, attempt int) string {
	name := fmt.Sprintf("unit-%s-%d", planID, seq)
	if attempt > 1 {
		name += "-r" + strconv.Itoa(attempt)
	}
	return name
}

// declaredArg is the one more word a task gets from the plan (the template's
// plan-arg, UNIT_PLAN_ARG to the command): what the unit declares it reads,
// "declared=" and the references of its needs joined by "+". A command that
// can hold its reads to a declaration does (scripts/ci/unit-go-test: read and
// not declared is red); another ignores the word. A declaration that is not a
// plain token of at most 256 characters is not cut to fit, which would be a
// shorter declaration than the unit's: the word is "declared-unknown" and the
// command says its reads were not held to anything.
func declaredArg(needs any) string {
	list, _ := needs.([]any)
	refs := make([]string, 0, len(list))
	for _, e := range list {
		doc, _ := e.(map[string]any)
		ref, ok := doc["ref"].(string)
		if !ok || ref == "" || strings.ContainsAny(ref, "+ \t\n") {
			return "declared-unknown"
		}
		refs = append(refs, ref)
	}
	sort.Strings(refs)
	arg := "declared=" + strings.Join(refs, "+")
	if !plainToken.MatchString(arg) {
		return "declared-unknown"
	}
	return arg
}

// TaskRunFor builds the TaskRun of a job.
func TaskRunFor(j Job) (map[string]any, error) {
	if j.Plan == nil {
		return nil, fmt.Errorf("unitexec: a job needs its plan")
	}
	in := j.Task.Inputs
	text := func(name string) string { s, _ := in[name].(string); return s }
	template, image := text("template"), text("image")
	script, _ := in["script"].(map[string]any)
	path, _ := script["path"].(string)
	switch {
	case template == "" || image == "" || path == "":
		return nil, fmt.Errorf("unitexec: %s %s cannot be dispatched: the plan gives it template %q, image %q, script %q", j.Task.Unit, j.Task.Task, template, image, path)
	case j.ShardTotal < 1 || j.ShardIndex < 0 || j.ShardIndex >= j.ShardTotal:
		return nil, fmt.Errorf("unitexec: part %d of %d", j.ShardIndex, j.ShardTotal)
	case j.Attempt < 1 || j.Seq < 0 || j.Namespace == "" || j.GiteaBase == "":
		return nil, fmt.Errorf("unitexec: a job needs an attempt, a number, a namespace and the Gitea base")
	case !sha256Hex.MatchString(j.Task.Key) || !sha1Hex.MatchString(j.Plan.Commit):
		return nil, fmt.Errorf("unitexec: %s %s: key %q or commit %q is not a hash", j.Task.Unit, j.Task.Task, j.Task.Key, j.Plan.Commit)
	}
	planID := PlanID(j.Plan)
	workdir := j.Plan.Repo
	if j.Task.Unit != "repo" {
		workdir += "/" + j.Task.Unit
	}
	pins := make([]string, 0, len(j.Plan.Pins))
	for _, p := range j.Plan.Pins {
		pins = append(pins, p.Repo+"@"+p.Commit)
	}
	sort.Strings(pins)
	params := [][2]string{
		{"repo-url", strings.TrimRight(j.GiteaBase, "/") + "/" + j.Plan.Repo + ".git"},
		{"revision", j.Plan.Commit},
		{"extra-clones", strings.Join(pins, "+")},
		{"image", image},
		{"workdir", workdir},
		{"command", sourceRoot + "/" + j.Plan.Repo + "/" + path},
		{"shard-index", strconv.Itoa(j.ShardIndex)},
		{"shard-total", strconv.Itoa(j.ShardTotal)},
		{"unit", j.Task.Unit},
		{"task", j.Task.Task},
	}
	if roles := text("db_roles"); roles != "" && strings.HasSuffix(template, "-db") {
		params = append(params, [2]string{"db-roles", roles})
	}
	params = append(params, [2]string{"plan-arg", declaredArg(in["needs"])})
	list := make([]any, 0, len(params))
	for _, p := range params {
		if !plainToken.MatchString(p[1]) {
			return nil, fmt.Errorf("unitexec: %s %s: parameter %s=%q is not a plain token the cluster admits from the platform", j.Task.Unit, j.Task.Task, p[0], p[1])
		}
		list = append(list, map[string]any{"name": p[0], "value": p[1]})
	}
	labels := map[string]any{
		LabelPlan: planID, LabelRepo: j.Plan.Repo, LabelTask: j.Task.Task, LabelKey: j.Task.Key[:32],
		LabelAttempt: strconv.Itoa(j.Attempt), LabelPurpose: purposeCIUnit,
	}
	if j.Tier != "" {
		labels[LabelTier] = j.Tier
	}
	spec := map[string]any{
		"taskRef": map[string]any{"name": template},
		"params":  list,
		"timeout": defaultTimeout,
	}
	pod := map[string]any{}
	if len(j.NodeSelector) > 0 {
		selector := make(map[string]any, len(j.NodeSelector))
		for k, v := range j.NodeSelector {
			selector[k] = v
		}
		pod["nodeSelector"] = selector
	}
	if len(j.Hosts) > 0 {
		hosts := make([]any, 0, len(j.Hosts))
		for _, h := range j.Hosts {
			hosts = append(hosts, h)
		}
		pod["affinity"] = map[string]any{"nodeAffinity": map[string]any{"requiredDuringSchedulingIgnoredDuringExecution": map[string]any{
			"nodeSelectorTerms": []any{map[string]any{"matchExpressions": []any{
				map[string]any{"key": j.HostLabel, "operator": "In", "values": hosts}}}}}}}
	}
	if len(pod) > 0 {
		spec["podTemplate"] = pod
	}
	// The packages a Node unit installs are in memory (task-unit-run.yaml, src): it
	// takes 1.7 to 1.9 GiB where the template asks for 1, and nine on one node were
	// past its memory (2026-12-10, one evicted). The template's other figures stay.
	if strings.Contains(image, "/node:") {
		spec["stepSpecs"] = []any{map[string]any{"name": "run", "computeResources": map[string]any{
			"requests": map[string]any{"cpu": "1", "memory": nodeUnitMemory}, "limits": map[string]any{"memory": "4Gi"}}}}
	}
	return map[string]any{
		"apiVersion": "tekton.dev/v1",
		"kind":       "TaskRun",
		"metadata": map[string]any{
			"name":        RunName(planID, j.Seq, j.Attempt),
			"namespace":   j.Namespace,
			"labels":      labels,
			"annotations": map[string]any{AnnotationUnit: j.Task.Unit, AnnotationKey: j.Task.Key},
		},
		"spec": spec,
	}, nil
}
