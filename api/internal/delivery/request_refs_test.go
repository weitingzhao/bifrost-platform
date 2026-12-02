package delivery

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	k8sruntime "k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	dynfake "k8s.io/client-go/dynamic/fake"
	k8sfake "k8s.io/client-go/kubernetes/fake"

	"github.com/weitingzhao/bifrost-platform/api/internal/config"
)

// TD-420 at creation, the legacy and CI pipelines, as their runs see refs: a
// signed full SHA Gitea answers for is fine, one it does not have is refused
// with the repository and the SHA, one whose lookup fails is unknown and does
// not refuse (review 510 B2; the legacy status would call it missing), a
// branch named like a SHA is taken (review 511 B3), and one repository that
// cannot be asked lets the request through, as the run's gate does (review
// 511 C2). A branch is not looked up.
func TestRequestRefsLegacyAndCIAtCreation(t *testing.T) {
	const present, missing, failing = factSHA1, factSHA2, "3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c3c"
	// a branch named like a full SHA, which the legacy and CI runs take (review 511 B3)
	const branchNamed = "4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d"
	// one repository whose commit lookup fails while the others answer (review 511 C2)
	const partly = "5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e5e"
	for _, name := range []string{"bifrost-deliver-stg", "bifrost-ci-platform"} {
		pipe := &unstructured.Unstructured{Object: map[string]any{"apiVersion": "tekton.dev/v1", "kind": "Pipeline",
			"metadata": map[string]any{"name": name, "namespace": "cicd"}, "spec": map[string]any{}}}
		// The legacy check covers what the Pipeline clones; CI covers its repository.
		repo := "bifrost-platform"
		if name == "bifrost-deliver-stg" {
			pipe = withClones(pipe, fixtureClones[name]...)
			repo = "bifrost-trade-core"
		}
		s := NewService(&config.ClusterEntry{ID: "test"})
		s.SetClientsetForTest(k8sfake.NewSimpleClientset())
		dyn := dynfake.NewSimpleDynamicClient(k8sruntime.NewScheme(), pipe)
		s.SetDynamicFactoryForTest(func() (dynamic.Interface, error) { return dyn, nil })
		var paths []string
		s.httpClient = &http.Client{Transport: contractTransport(func(r *http.Request) (*http.Response, error) {
			paths = append(paths, r.URL.Path)
			code, body := http.StatusOK, "[]"
			first := "/api/v1/repos/bifrost/" + repo + "/"
			switch {
			case strings.HasSuffix(r.URL.Path, "/branches"):
				body = `[{"name":"` + branchNamed + `","commit":{"id":"` + present + `"}}]`
			case strings.HasSuffix(r.URL.Path, "/git/commits/"+present):
				body = `{"sha":"` + present + `"}`
			case strings.HasSuffix(r.URL.Path, "/git/commits/"+failing),
				strings.HasSuffix(r.URL.Path, "/git/commits/"+partly) && strings.HasPrefix(r.URL.Path, first):
				code, body = http.StatusServiceUnavailable, "busy"
			case strings.Contains(r.URL.Path, "/git/commits/"):
				code, body = http.StatusNotFound, "{}"
			}
			return &http.Response{StatusCode: code, Body: io.NopCloser(strings.NewReader(body)), Header: http.Header{}, Request: r}, nil
		})}
		check := func(rev string) error {
			return s.CheckRequestRefs(context.Background(), map[string]any{"name": name, "revision": rev, "who": "owner"})
		}
		if err := check(present); err != nil {
			t.Errorf("%s, a commit Gitea has: %v", name, err)
		}
		if err := check(missing); err == nil || !strings.Contains(err.Error(), "revision is missing in: ") ||
			!strings.Contains(err.Error(), missing) || !strings.Contains(err.Error(), repo+" (ref") {
			t.Errorf("%s, a commit Gitea does not have: %v", name, err)
		}
		if err := check(failing); err != nil {
			t.Errorf("%s, a commit whose lookup fails: %v (unknown is not missing)", name, err)
		}
		if err := check(branchNamed); err != nil {
			t.Errorf("%s, a branch named like a SHA, which the run takes: %v", name, err)
		}
		if err := check(partly); err != nil {
			t.Errorf("%s, one repository unknown and the rest without it, which the run lets through: %v", name, err)
		}
		paths = nil
		err := check("main")
		switch {
		case isCIPipeline(name) && (err == nil || !strings.Contains(err.Error(), "40-character")):
			t.Errorf("%s runs a full SHA, as at the run: %v", name, err)
		case !isCIPipeline(name) && err != nil:
			t.Errorf("%s, a branch: %v", name, err)
		case len(paths) != 0:
			t.Errorf("%s, a branch was looked up: %v", name, paths)
		}
	}
}
