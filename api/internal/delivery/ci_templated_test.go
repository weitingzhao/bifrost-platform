package delivery

import (
	"context"
	"encoding/json"
	"path/filepath"
	"sort"
	"strings"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	k8stesting "k8s.io/client-go/testing"
)

// 决定 2026-12-01：新仓库 CI 照模板生成（R0C）. A repository's CI rendered
// from infra's template names its repository in the Pipeline's own labels; the
// platform starts it from that declaration, with no list of repositories of
// its own. Before: start_pipeline_run took bifrost-ci-engine down the general
// path, whose ref check looked for the engine commit in eight other
// repositories and refused it.

func templatedPipe(name string, labels map[string]any) *unstructured.Unstructured {
	return &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "tekton.dev/v1", "kind": "Pipeline",
		"metadata": map[string]any{"name": name, "namespace": "cicd", "labels": labels},
		"spec":     map[string]any{"params": []any{map[string]any{"name": "revision", "type": "string"}}},
	}}
}

func TestDeclaredCIRepo(t *testing.T) {
	ok := map[string]any{ciPurposeLabel: "ci", ciRepoLabel: "bifrost-foo"}
	cases := []struct {
		about string
		name  string
		pipe  *unstructured.Unstructured
		want  string
	}{
		{"the template's labels", "bifrost-ci-foo", templatedPipe("bifrost-ci-foo", ok), "bifrost-foo"},
		{"no Pipeline", "bifrost-ci-foo", nil, ""},
		// The cache trim is a bifrost-ci- Pipeline the action starts with any
		// revision; it is not a repository's CI.
		{"purpose ci-cache", "bifrost-ci-cache-trim", templatedPipe("bifrost-ci-cache-trim", map[string]any{ciPurposeLabel: "ci-cache", ciRepoLabel: "bifrost-foo"}), ""},
		{"purpose ci-gate", "bifrost-ci-foo", templatedPipe("bifrost-ci-foo", map[string]any{ciPurposeLabel: "ci-gate", ciRepoLabel: "bifrost-foo"}), ""},
		{"no repo label", "bifrost-ci-foo", templatedPipe("bifrost-ci-foo", map[string]any{ciPurposeLabel: "ci"}), ""},
		{"a repo label that is no repository name", "bifrost-ci-foo", templatedPipe("bifrost-ci-foo", map[string]any{ciPurposeLabel: "ci", ciRepoLabel: "../bifrost-foo"}), ""},
		{"a name without the prefix", "bifrost-build-foo", templatedPipe("bifrost-build-foo", ok), ""},
		{"a Pipeline of another name", "bifrost-ci-foo", templatedPipe("bifrost-ci-bar", ok), ""},
		// The four keep their own inputs whatever their labels say.
		{"one of the four", "bifrost-ci-platform", templatedPipe("bifrost-ci-platform", ok), ""},
	}
	for _, c := range cases {
		if got := declaredCIRepo(c.name, c.pipe); got != c.want {
			t.Errorf("%s: declaredCIRepo = %q, want %q", c.about, got, c.want)
		}
	}
}

// templatedCIInInfra is each templated CI Pipeline in infra with the
// TriggerTemplate of the same file that starts it.
func templatedCIInInfra(t *testing.T) map[string][2]*unstructured.Unstructured {
	t.Helper()
	paths, err := filepath.Glob(filepath.Join(infraTektonDir(t), "pipeline-ci-*.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	out := map[string][2]*unstructured.Unstructured{}
	for _, path := range paths {
		var pipe, template *unstructured.Unstructured
		objects := readYAMLObjects(t, path)
		for _, obj := range objects {
			if obj.GetKind() == "Pipeline" && declaredCIRepo(obj.GetName(), obj) != "" {
				pipe = obj
			}
		}
		if pipe == nil {
			continue
		}
		for _, obj := range objects {
			if obj.GetKind() != "TriggerTemplate" {
				continue
			}
			templates, _, _ := unstructured.NestedSlice(obj.Object, "spec", "resourcetemplates")
			if len(templates) == 1 {
				if ref, _, _ := unstructured.NestedString(templates[0].(map[string]any), "spec", "pipelineRef", "name"); ref == pipe.GetName() {
					template = obj
				}
			}
		}
		if template == nil {
			t.Fatalf("%s: templated CI %s has no TriggerTemplate in its file", path, pipe.GetName())
		}
		out[pipe.GetName()] = [2]*unstructured.Unstructured{pipe, template}
	}
	return out
}

func sortParams(spec map[string]any) {
	params, _ := spec["params"].([]any)
	sort.SliceStable(params, func(i, j int) bool {
		return params[i].(map[string]any)["name"].(string) < params[j].(map[string]any)["name"].(string)
	})
}

func deleteWorkspaceSize(spec map[string]any) {
	workspaces, _ := spec["workspaces"].([]any)
	for _, raw := range workspaces {
		if ws, _ := raw.(map[string]any); ws != nil {
			unstructured.RemoveNestedField(ws, "volumeClaimTemplate", "spec", "resources")
		}
	}
}

// A run the platform starts of a templated CI is the run the push trigger
// starts, but for what the trigger alone passes: the pushed ref (so the image a
// push to main builds is never built from here), the CI node, and the size of
// the source volume. Positive controls: without the ref delete the case fails
// on that one param; without the size delete on 2Gi against the template's
// size.
func TestTemplatedCIRunMatchesItsTrigger(t *testing.T) {
	found := templatedCIInInfra(t)
	if found["bifrost-ci-engine"][0] == nil {
		t.Fatalf("bifrost-ci-engine is not a templated CI in infra: %v", found)
	}
	for name, pair := range found {
		pipe, template := pair[0], pair[1]
		repo := declaredCIRepo(name, pipe)
		t.Run(name, func(t *testing.T) {
			templates, _, _ := unstructured.NestedSlice(template.Object, "spec", "resourcetemplates")
			b, err := json.Marshal(templates[0])
			if err != nil {
				t.Fatal(err)
			}
			text := strings.ReplaceAll(string(b), "$(tt.params.revision)", factSHA1)
			text = strings.ReplaceAll(text, "$(tt.params.ref)", "refs/heads/main")
			var expected map[string]any
			if err := json.Unmarshal([]byte(text), &expected); err != nil {
				t.Fatal(err)
			}
			if label, _, _ := unstructured.NestedString(expected, "metadata", "labels", ciRepoLabel); label != repo {
				t.Fatalf("trigger records runs under %q, the Pipeline declares %q", label, repo)
			}
			wantSpec := expected["spec"].(map[string]any)
			wantSpec["params"] = withoutParam(wantSpec["params"].([]any), "ref")

			spec, rev, err := buildPipelineRunSpec(name, factSHA1, "", nil, pipe, false)
			if err != nil || rev != factSHA1 {
				t.Fatal(rev, err)
			}
			run, err := unstructuredFrom(map[string]any{"spec": spec})
			if err != nil {
				t.Fatal(err)
			}
			gotSpec := run.Object["spec"].(map[string]any)
			for _, s := range []map[string]any{gotSpec, wantSpec} {
				deleteAffinity(s)
				deleteWorkspaceSize(s)
				sortParams(s)
			}
			if selector, ok := nestedSelector(wantSpec); ok {
				delete(selector, ciAnyNodeKey)
			}
			assertJSONEqual(t, gotSpec, wantSpec)

			s, dyn, _ := contractService(t, pipe, "present")
			response, _, err := s.StartPipelineRun(context.Background(), name, factSHA1, "", "", nil)
			if err != nil || !response.OK {
				t.Fatal(response, err)
			}
			created := createdContractRun(t, dyn)
			labels := created.GetLabels()
			if labels[ciRepoLabel] != repo || labels["bifrost.io/revision"] != factSHA1 || labels["tekton.dev/pipeline"] != name {
				t.Fatal(labels)
			}
			createdSpec := created.Object["spec"].(map[string]any)
			deleteAffinity(createdSpec)
			deleteWorkspaceSize(createdSpec)
			sortParams(createdSpec)
			assertJSONEqual(t, createdSpec, wantSpec)
			if err := s.CheckRequestRefs(context.Background(), map[string]any{"name": name, "revision": factSHA1}); err != nil {
				t.Fatalf("request check: %v", err)
			}
		})
	}
}

// What a templated CI refuses: anything but the revision (its ref above all,
// which would build and push the image), a tag, a commit that is not a full
// SHA, and a commit its repository does not have. Each refusal comes before
// any create.
func TestTemplatedCIRefusals(t *testing.T) {
	pipe := templatedPipe("bifrost-ci-foo", map[string]any{ciPurposeLabel: "ci", ciRepoLabel: "bifrost-foo"})
	s, dyn, _ := contractService(t, pipe, "present")
	assertContractRefused(t, s, dyn, "bifrost-ci-foo", factSHA1, map[string]string{"ref": "refs/heads/main"}, `param "ref" cannot be set by the caller for CI`)
	assertContractRefused(t, s, dyn, "bifrost-ci-foo", "main", nil, "must be a 40-character lowercase git SHA")
	if resp, _, err := s.StartPipelineRun(context.Background(), "bifrost-ci-foo", factSHA1, "1.2.3", "", nil); err == nil || resp.OK || !strings.Contains(resp.Message, "CI builds no image") {
		t.Fatalf("tag: %+v %v", resp, err)
	}
	if err := s.CheckRequestRefs(context.Background(), map[string]any{"name": "bifrost-ci-foo", "revision": factSHA1, "params": map[string]any{"ref": "refs/heads/main"}}); err == nil {
		t.Fatal("request check took a ref")
	}
	missing, dynMissing, _ := contractService(t, pipe, "missing")
	assertContractRefused(t, missing, dynMissing, "bifrost-ci-foo", factSHA1, nil, "missing in: bifrost-foo")
	for _, action := range dyn.Actions() {
		if action.GetVerb() == "create" {
			t.Fatalf("a refusal reached create: %v", action)
		}
	}
}

// A Pipeline relabelled between the start's first read and its second is not
// started under the rules of the first: no create.
func TestTemplatedCIRelabelledWhileStarting(t *testing.T) {
	pipe := templatedPipe("bifrost-ci-foo", map[string]any{ciPurposeLabel: "ci", ciRepoLabel: "bifrost-foo"})
	s, dyn, _ := contractService(t, pipe, "present")
	gets := 0
	dyn.PrependReactor("get", "pipelines", func(k8stesting.Action) (bool, k8sruntime.Object, error) {
		gets++
		if gets == 1 {
			return true, pipe.DeepCopy(), nil
		}
		relabelled := pipe.DeepCopy()
		relabelled.SetLabels(map[string]string{ciPurposeLabel: "ci", ciRepoLabel: "bifrost-bar"})
		return true, relabelled, nil
	})
	assertContractRefused(t, s, dyn, "bifrost-ci-foo", factSHA1, nil, "changed its CI labels")
}

// The cache trim keeps the general path: started with any revision, no SHA asked.
func TestCacheTrimIsNotTemplatedCI(t *testing.T) {
	pipe := infraPipelines(t)["bifrost-ci-cache-trim"]
	if pipe == nil {
		t.Skip("infra has no bifrost-ci-cache-trim")
	}
	if repo := declaredCIRepo("bifrost-ci-cache-trim", pipe); repo != "" {
		t.Fatalf("cache trim read as the CI of %q", repo)
	}
	if _, _, err := buildPipelineRunSpec("bifrost-ci-cache-trim", "main", "", nil, pipe, false); err != nil {
		t.Fatal(err)
	}
}
