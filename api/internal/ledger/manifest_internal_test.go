package ledger

import (
	"context"
	"errors"
	"slices"
	"testing"
)

// 2026-12-05: 0-foundation's comment-only k8s commits (0ddafb19, 75c4f2f4,
// 3e99bda8) read "on main, not on PROD" for ever; their manifests hold the
// same documents before and after.
func TestSameManifestIgnoresCommentsOnly(t *testing.T) {
	before := "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  k: v\n"
	after := "# why this map exists\napiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a  # owner: foundation\n\ndata:\n  k: \"v\"\n"
	if !SameManifest(before, after) {
		t.Fatal("comments, a blank line and quoting changed nothing")
	}
	// Positive control: a field's value changes.
	if SameManifest(before, "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: a\ndata:\n  k: w\n") {
		t.Fatal("a changed value read as the same")
	}
	// A comment-looking line inside a block scalar is data: a script's text.
	script := "data:\n  run.sh: |\n    echo hi\n"
	if SameManifest(script, "data:\n  run.sh: |\n    # say hi\n    echo hi\n") {
		t.Fatal("a line added inside a block scalar read as a comment")
	}
	// Documents count in order, and text that does not decode is not the same.
	if SameManifest("a: 1\n---\nb: 2\n", "b: 2\n---\na: 1\n") {
		t.Fatal("reordered documents read as the same")
	}
	if SameManifest("a: 1\n", "a: [1\n") {
		t.Fatal("broken YAML read as the same")
	}
}

func TestManifestsToCompareOnlyK8sYAML(t *testing.T) {
	got := ManifestsToCompare(governanceRepo, []string{"agent-config/x.md", "k8s/base/a.yaml", "k8s/overlays/prod/b.yml"}, false)
	if !slices.Equal(got, []string{"k8s/base/a.yaml", "k8s/overlays/prod/b.yml"}) {
		t.Fatalf("got %v", got)
	}
	for name, c := range map[string]struct {
		repo      string
		files     []string
		truncated bool
	}{
		"another repository":    {"bifrost-platform", []string{"k8s/a.yaml"}, false},
		"a file outside k8s":    {governanceRepo, []string{"k8s/a.yaml", "tekton/p.yaml"}, false},
		"a k8s file not YAML":   {governanceRepo, []string{"k8s/a.yaml", "k8s/run.sh"}, false},
		"a list maybe cut":      {governanceRepo, []string{"k8s/a.yaml"}, true},
		"governance files only": {governanceRepo, []string{"docs/a.md"}, false},
	} {
		if got := ManifestsToCompare(c.repo, c.files, c.truncated); got != nil {
			t.Errorf("%s: got %v, want nil", name, got)
		}
	}
	many := make([]string, maxManifestCompare+1)
	for i := range many {
		many[i] = "k8s/a.yaml"
	}
	if ManifestsToCompare(governanceRepo, many, false) != nil {
		t.Error("more than the bound compared")
	}
}

type fakeManifests struct {
	parents []string
	files   map[string]string // ref + ":" + path
	err     error
}

func (f fakeManifests) CommitParents(context.Context, string, string) ([]string, bool, error) {
	return f.parents, f.parents != nil, f.err
}

func (f fakeManifests) FileAt(_ context.Context, _, ref, p string) (string, bool, error) {
	v, ok := f.files[ref+":"+p]
	return v, ok, nil
}

// 2026-12-05: the same commits, read at the commit and its parent.
func TestSameManifestsComparesAtTheParent(t *testing.T) {
	ctx := context.Background()
	f := fakeManifests{parents: []string{"p"}, files: map[string]string{
		"p:k8s/a.yaml": "a: 1\n", "c:k8s/a.yaml": "# note\na: 1\n",
		"p:k8s/b.yaml": "b: 1\n", "c:k8s/b.yaml": "b: 2\n",
	}}
	if same, err := SameManifests(ctx, f, "r", "c", []string{"k8s/a.yaml"}); err != nil || !same {
		t.Fatalf("comment only: same=%v err=%v", same, err)
	}
	// Positive control: one file of two changes a value.
	if same, _ := SameManifests(ctx, f, "r", "c", []string{"k8s/a.yaml", "k8s/b.yaml"}); same {
		t.Fatal("a changed value read as the same")
	}
	if same, _ := SameManifests(ctx, f, "r", "c", []string{"k8s/new.yaml"}); same {
		t.Fatal("a file missing on one side read as the same")
	}
	if same, _ := SameManifests(ctx, fakeManifests{parents: []string{"p", "q"}, files: f.files}, "r", "c", []string{"k8s/a.yaml"}); same {
		t.Fatal("a merge commit read as the same")
	}
	if same, _ := SameManifests(ctx, f, "r", "c", nil); same {
		t.Fatal("no paths read as the same")
	}
	if _, err := SameManifests(ctx, fakeManifests{err: errors.New("down")}, "r", "c", []string{"k8s/a.yaml"}); err == nil {
		t.Fatal("a failed read was not an error")
	}
}
