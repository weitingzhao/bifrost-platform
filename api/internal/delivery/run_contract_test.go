package delivery

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"maps"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime"
	"sort"
	"strings"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	kyaml "k8s.io/apimachinery/pkg/util/yaml"
)

func infraTektonDir(t *testing.T) string {
	t.Helper()
	_, file, _, ok := runtime.Caller(0)
	if !ok {
		t.Fatal("runtime.Caller")
	}
	dir := filepath.Clean(filepath.Join(filepath.Dir(file), "../../../../bifrost-trade-infra/k8s/cicd/tekton"))
	if _, err := os.Stat(dir); os.IsNotExist(err) {
		// Isolated implementation workspaces name the read-only sibling infra/.
		alternate := filepath.Clean(filepath.Join(filepath.Dir(file), "../../../../infra/k8s/cicd/tekton"))
		if _, err := os.Stat(alternate); err == nil {
			dir = alternate
		}
	}
	if _, err := os.Stat(dir); err != nil {
		// clone-infra places the checkout beside platform in Tekton's source workspace.
		// CI YAML does not set BIFROST_CI, so also recognize the workspace path.
		if os.Getenv("BIFROST_CI") != "" || os.Getenv("CI") != "" || strings.HasPrefix(filepath.ToSlash(file), "/workspace/") {
			t.Fatalf("CI requires sibling infra checkout: %v", err)
		}
		t.Skipf("sibling infra checkout absent: %v", err)
	}
	return dir
}

func readYAMLObjects(t *testing.T, path string) []*unstructured.Unstructured {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	dec := kyaml.NewYAMLOrJSONDecoder(f, 4096)
	var out []*unstructured.Unstructured
	for {
		var m map[string]any
		err := dec.Decode(&m)
		if err == io.EOF {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if len(m) > 0 {
			out = append(out, &unstructured.Unstructured{Object: m})
		}
	}
	return out
}

func infraPipelines(t *testing.T) map[string]*unstructured.Unstructured {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(infraTektonDir(t), "pipeline-*.yaml"))
	if err != nil || len(paths) == 0 {
		t.Fatalf("pipeline definitions: %v", err)
	}
	out := map[string]*unstructured.Unstructured{}
	for _, path := range paths {
		for _, obj := range readYAMLObjects(t, path) {
			if obj.GetKind() == "Pipeline" {
				out[obj.GetName()] = obj
			}
		}
	}
	return out
}

// Platform CI clones infra main. These fixtures pin platform behaviour, not
// infra definitions; ratchet, infra-run and trigger-equivalence tests read live infra.
// Declarations were taken from infra ab9a593, used for the main 2726c47 golden.
func baselinePipelines(t *testing.T) map[string]*unstructured.Unstructured {
	t.Helper()
	raw, err := os.ReadFile("testdata/non_ci_pipelines_main.json")
	if err != nil {
		t.Fatal(err)
	}
	var objects []map[string]any
	if err := json.Unmarshal(raw, &objects); err != nil {
		t.Fatal(err)
	}
	out := map[string]*unstructured.Unstructured{}
	for _, object := range objects {
		obj := &unstructured.Unstructured{Object: object}
		out[obj.GetName()] = obj
	}
	return out
}

func baselineRunSpecs(t *testing.T) map[string]any {
	t.Helper()
	pipes := baselinePipelines(t)
	names := map[string]bool{"unknown": true, "bifrost-smoke": true, "bifrost-clone-frontend-smoke": true, "bifrost-build-flex-query": true}
	for name := range mainKanikoNames {
		if isInfraPipeline(name) {
			// Infra did not exist in this baseline; infra_run_test pins its runs.
			continue
		}
		names[name] = true
	}
	out := map[string]any{}
	for name := range names {
		pipe := pipes[name]
		if pipe == nil {
			pipe = &unstructured.Unstructured{Object: map[string]any{"spec": map[string]any{}}}
		}
		for _, tagged := range []bool{false, true} {
			tag := ""
			suffix := "empty"
			if tagged {
				tag = "1.2.3"
				suffix = "tagged"
			}
			spec, rev, err := buildPipelineRunSpec(name, factSHA1, tag, nil, pipe, mainKanikoNames[name])
			if err != nil {
				t.Fatal(err)
			}
			out[name+"/"+suffix] = map[string]any{"spec": spec, "revision": rev}
		}
	}
	return out
}

func TestNonCIRunsUnchangedFromMain(t *testing.T) {
	want, err := os.ReadFile("testdata/non_ci_runs_main.json")
	if err != nil {
		t.Fatal(err)
	}
	got, err := json.MarshalIndent(baselineRunSpecs(t), "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	if string(append(got, '\n')) != string(want) {
		t.Fatal("non-CI run JSON differs from main 2726c47 baseline")
	}
}

func TestPipelineRunRequirementsRatchet(t *testing.T) {
	count := 0
	for name, pipe := range infraPipelines(t) {
		if !isCIPipeline(name) && !pipelineTakesRevision(name) && len(pipelineRunWorkspaces(name)) == 0 && !mainKanikoNames[name] {
			continue
		}
		count++
		t.Run(name, func(t *testing.T) {
			extra := map[string]string{}
			if name == "bifrost-ci-python" {
				extra["repo"] = pythonCIRepos[0]
			}
			tag := "1.2.3"
			if isCIPipeline(name) || isInfraPipeline(name) {
				tag = ""
			}
			spec, _, err := buildPipelineRunSpec(name, factSHA1, tag, extra, pipe, kanikoInInfra(t, pipe))
			if err != nil {
				t.Fatal(err)
			}
			run, err := unstructuredFrom(map[string]any{"spec": spec})
			if err != nil {
				t.Fatal(err)
			}
			if err := validateRunRequirements(pipe, run); err != nil {
				t.Fatal(err)
			}
		})
	}
	if count < 13 {
		t.Fatalf("only %d supported pipelines checked", count)
	}
}

// ciTriggerCase is one CI TriggerTemplate in infra trigger-trade-ci.yaml, with
// the template params substituted the way a push would fill them.
type ciTriggerCase struct {
	name, repo string
	expected   map[string]any    // the trigger's resource template, substituted
	extra      map[string]string // what the platform caller passes for this case
}

func ciTriggerCases(t *testing.T) []ciTriggerCase {
	t.Helper()
	var out []ciTriggerCase
	for _, obj := range readYAMLObjects(t, filepath.Join(infraTektonDir(t), "trigger-trade-ci.yaml")) {
		if obj.GetKind() != "TriggerTemplate" {
			continue
		}
		templates, ok, err := unstructured.NestedSlice(obj.Object, "spec", "resourcetemplates")
		if err != nil || !ok || len(templates) != 1 {
			t.Fatal(obj.GetName(), err)
		}
		template := templates[0].(map[string]any)
		name, _, _ := unstructured.NestedString(template, "spec", "pipelineRef", "name")
		if !isCIPipeline(name) {
			continue
		}
		defaults := map[string]string{}
		raw, _, _ := unstructured.NestedSlice(obj.Object, "spec", "params")
		for _, p := range raw {
			m := p.(map[string]any)
			if v, ok := m["default"].(string); ok {
				defaults[m["name"].(string)] = v
			}
		}
		defaults["revision"] = factSHA1
		if name == "bifrost-ci-infra" {
			defaults["base"], defaults["purpose"] = factSHA2, "push"
		}
		repos := []string{"bifrost-platform"}
		switch name {
		case "bifrost-ci-frontend":
			repos = []string{"bifrost-trade-frontend"}
		case "bifrost-ci-python":
			repos = pythonCIRepos
		case "bifrost-ci-infra":
			repos = []string{"bifrost-trade-infra"}
		}
		for _, repo := range repos {
			values := maps.Clone(defaults)
			values["repo"] = repo
			b, err := json.Marshal(template)
			if err != nil {
				t.Fatal(err)
			}
			text := string(b)
			for k, v := range values {
				text = strings.ReplaceAll(text, "$(tt.params."+k+")", v)
			}
			var expected map[string]any
			if err := json.Unmarshal([]byte(text), &expected); err != nil {
				t.Fatal(err)
			}
			extra := map[string]string{}
			if name == "bifrost-ci-python" {
				extra["repo"] = repo
			}
			if name == "bifrost-ci-infra" {
				extra["base"], extra["purpose"] = values["base"], values["purpose"]
			}
			out = append(out, ciTriggerCase{name: name, repo: repo, expected: expected, extra: extra})
		}
	}
	return out
}

// platformParamDiffs lists how the params a platform-started run passes differ
// from the trigger's run of the same Pipeline. Only the platform's own params
// are compared (TD-559): each must be declared by the Pipeline and passed by
// the trigger under the same name with the same value. What only the trigger
// passes (the pushed ref, say) and params the Pipeline adds with a default are
// not differences; a Pipeline param the platform leaves out without a default
// is caught by validateRunRequirements.
func platformParamDiffs(platform, trigger []any, pipe *unstructured.Unstructured) []string {
	declared := declaredPipelineParams(pipe)
	want := map[string]any{}
	for _, raw := range trigger {
		p := raw.(map[string]any)
		want[p["name"].(string)] = p["value"]
	}
	var diffs []string
	seen := map[string]bool{}
	for _, raw := range platform {
		p := raw.(map[string]any)
		name := p["name"].(string)
		if seen[name] {
			diffs = append(diffs, "platform passes "+name+" twice")
		}
		seen[name] = true
		if !declared[name] {
			diffs = append(diffs, "the Pipeline does not declare "+name)
		}
		value, ok := want[name]
		switch {
		case !ok:
			diffs = append(diffs, "the trigger does not pass "+name)
		case !reflect.DeepEqual(value, p["value"]):
			diffs = append(diffs, fmt.Sprintf("%s: platform %v, trigger %v", name, p["value"], value))
		}
	}
	if len(platform) == 0 {
		diffs = append(diffs, "platform passes no params")
	}
	sort.Strings(diffs)
	return diffs
}

func specParams(spec map[string]any) []any {
	params, _ := spec["params"].([]any)
	return params
}

// A CI run the platform starts passes the params the push trigger passes, by
// name and value — only the params the platform passes, nothing else of the
// spec (TD-559: infra may add a defaulted Pipeline param, a trigger-only param,
// or change node placement without a platform landing).
// Positive control (TestCIRunTriggerEquivalenceCatchesRenames): renaming or
// removing a param the platform passes, in the infra Pipeline or in the
// trigger, makes this test fail; adding a param with a default does not.
func TestCIRunTriggerEquivalence(t *testing.T) {
	pipes := infraPipelines(t)
	names := map[string]bool{}
	for _, c := range ciTriggerCases(t) {
		names[c.name] = true
		t.Run(c.name+"/"+c.repo, func(t *testing.T) {
			pipe := pipes[c.name]
			if pipe == nil {
				t.Fatal("infra Pipeline missing", c.name)
			}
			wantSpec := c.expected["spec"].(map[string]any)
			spec, _, err := buildPipelineRunSpec(c.name, factSHA1, "", c.extra, pipe, false)
			if err != nil {
				t.Fatal(err)
			}
			run, err := unstructuredFrom(map[string]any{"spec": spec})
			if err != nil {
				t.Fatal(err)
			}
			if diffs := platformParamDiffs(specParams(run.Object["spec"].(map[string]any)), specParams(wantSpec), pipe); len(diffs) > 0 {
				t.Fatal(diffs)
			}
			s, dyn, _ := contractService(t, pipe, "present")
			response, _, err := s.StartPipelineRun(context.Background(), c.name, factSHA1, "", "", c.extra)
			if err != nil || !response.OK {
				t.Fatal(response, err)
			}
			created := createdContractRun(t, dyn)
			if created.GetLabels()["bifrost.io/repo"] != c.repo || created.GetLabels()["bifrost.io/revision"] != factSHA1 || created.GetLabels()["bifrost.io/trigger"] != "platform-api" || created.GetLabels()["tekton.dev/pipeline"] != c.name {
				t.Fatal(created.GetLabels())
			}
			if err := validateRunRequirements(pipe, created); err != nil {
				t.Fatal(err)
			}
			if diffs := platformParamDiffs(specParams(created.Object["spec"].(map[string]any)), specParams(wantSpec), pipe); len(diffs) > 0 {
				t.Fatal(diffs)
			}
			if ref, _, _ := unstructured.NestedString(created.Object, "spec", "pipelineRef", "name"); ref != c.name {
				t.Fatalf("platform run names Pipeline %q", ref)
			}
			wantLabel, _, _ := unstructured.NestedString(c.expected, "metadata", "labels", "bifrost.io/repo")
			if wantLabel != c.repo {
				t.Fatalf("trigger repo label %q differs", wantLabel)
			}
		})
	}
	if len(names) != 4 {
		t.Fatalf("matched %d CI templates: %v", len(names), names)
	}
}

// Positive control for TestCIRunTriggerEquivalence, on the live infra files:
// every param the platform passes is renamed and removed in turn, in the
// trigger and in the Pipeline, and each change must be reported; a new
// Pipeline param with a default, and a param only the trigger passes, must not.
func TestCIRunTriggerEquivalenceCatchesRenames(t *testing.T) {
	pipes := infraPipelines(t)
	checked := 0
	for _, c := range ciTriggerCases(t) {
		pipe := pipes[c.name]
		build := func(pipe *unstructured.Unstructured) ([]any, error) {
			spec, _, err := buildPipelineRunSpec(c.name, factSHA1, "", c.extra, pipe, false)
			if err != nil {
				return nil, err
			}
			run, err := unstructuredFrom(map[string]any{"spec": spec})
			if err != nil {
				return nil, err
			}
			if err := validateRunRequirements(pipe, run); err != nil {
				return nil, err
			}
			return specParams(run.Object["spec"].(map[string]any)), nil
		}
		trigger := specParams(c.expected["spec"].(map[string]any))
		platform, err := build(pipe)
		if err != nil {
			t.Fatal(c.name, err)
		}

		// Additions are not differences.
		added := pipe.DeepCopy()
		declared, _, _ := unstructured.NestedSlice(added.Object, "spec", "params")
		_ = unstructured.SetNestedSlice(added.Object, append(declared, map[string]any{"name": "td559-new", "type": "string", "default": ""}), "spec", "params")
		got, err := build(added)
		if err != nil {
			t.Fatalf("%s: a defaulted Pipeline param broke the run: %v", c.name, err)
		}
		withExtra := append(append([]any{}, trigger...), map[string]any{"name": "td559-trigger-only", "value": "x"})
		if diffs := platformParamDiffs(got, withExtra, added); len(diffs) > 0 {
			t.Fatalf("%s: additions reported as differences: %v", c.name, diffs)
		}

		for _, raw := range platform {
			param := raw.(map[string]any)["name"].(string)
			checked++
			renamed := func(params []any) []any {
				out := []any{}
				for _, raw := range params {
					p := maps.Clone(raw.(map[string]any))
					if p["name"] == param {
						p["name"] = param + "Renamed"
					}
					out = append(out, p)
				}
				return out
			}
			// Trigger: renamed, removed, other value.
			changedValue := []any{}
			for _, raw := range trigger {
				p := maps.Clone(raw.(map[string]any))
				if p["name"] == param {
					p["value"] = fmt.Sprint(p["value"]) + "-changed"
				}
				changedValue = append(changedValue, p)
			}
			for what, tr := range map[string][]any{"renamed": renamed(trigger), "removed": withoutParam(trigger, param), "changed": changedValue} {
				if diffs := platformParamDiffs(platform, tr, pipe); len(diffs) == 0 {
					t.Errorf("%s: %s %s in the trigger went unnoticed", c.name, what, param)
				}
			}
			// Pipeline: renamed, removed (with or without a default left behind).
			for what, params := range map[string][]any{"renamed": renamed(declared), "removed": withoutParam(declared, param)} {
				bad := pipe.DeepCopy()
				if err := unstructured.SetNestedSlice(bad.Object, params, "spec", "params"); err != nil {
					t.Fatal(err)
				}
				got, err := build(bad)
				if err == nil && len(platformParamDiffs(got, trigger, bad)) == 0 {
					t.Errorf("%s: %s %s in the Pipeline went unnoticed", c.name, what, param)
				}
			}
		}
	}
	if checked < 8 {
		t.Fatalf("only %d platform params checked", checked)
	}
}

func TestPythonCIRepoFilterEquivalence(t *testing.T) {
	found := false
	for _, obj := range readYAMLObjects(t, filepath.Join(infraTektonDir(t), "trigger-trade-ci.yaml")) {
		if obj.GetKind() != "EventListener" {
			continue
		}
		triggers, _, _ := unstructured.NestedSlice(obj.Object, "spec", "triggers")
		for _, raw := range triggers {
			trigger := raw.(map[string]any)
			if trigger["name"] != "python-ci" {
				continue
			}
			found = true
			interceptors := trigger["interceptors"].([]any)
			filter := ""
			for _, raw := range interceptors {
				for _, p := range raw.(map[string]any)["params"].([]any) {
					m := p.(map[string]any)
					if m["name"] == "filter" {
						filter = m["value"].(string)
					}
				}
			}
			re := regexp.MustCompile(`body\.repository\.name in \[([^]]+)\]`)
			match := re.FindStringSubmatch(filter)
			if len(match) != 2 {
				t.Fatal("cannot parse python-ci repo filter", filter)
			}
			list := []string{}
			for _, part := range strings.Split(match[1], ",") {
				list = append(list, strings.Trim(strings.TrimSpace(part), "'"))
			}
			got := append([]string{}, pythonCIRepos...)
			sort.Strings(got)
			sort.Strings(list)
			assertJSONEqual(t, got, list)
		}
	}
	if !found {
		t.Fatal("python-ci filter missing")
	}
}

func nestedSelector(spec map[string]any) (map[string]any, bool) {
	template, _ := spec["taskRunTemplate"].(map[string]any)
	pod, _ := template["podTemplate"].(map[string]any)
	selector, ok := pod["nodeSelector"].(map[string]any)
	return selector, ok
}

func deleteAffinity(spec map[string]any) {
	template, _ := spec["taskRunTemplate"].(map[string]any)
	if pod, _ := template["podTemplate"].(map[string]any); pod != nil {
		delete(pod, "affinity")
	}
}

// withoutParam is params without the one named name.
func withoutParam(params []any, name string) []any {
	out := make([]any, 0, len(params))
	for _, p := range params {
		if m, ok := p.(map[string]any); ok && m["name"] == name {
			continue
		}
		out = append(out, p)
	}
	return out
}
