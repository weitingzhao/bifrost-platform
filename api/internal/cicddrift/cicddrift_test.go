package cicddrift

import (
	"encoding/json"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/canon"
	"reflect"
	"strings"
	"testing"
	"time"
)

func live(kind, name string, obj map[string]any) Live {
	return Live{Kind: kind, Name: name, Object: obj}
}

// The 2026-11-30 hand reading of cicd found a Task whose main fix had not been
// applied for 11 days (Task bifrost-kaniko-platform-api-stg, eecb9c71); a pass
// names such an object and the field that differs.
func TestCompareNamesAFieldTheClusterDoesNotHold(t *testing.T) {
	files := map[string][]byte{
		"k8s/cicd/tekton/task.yaml": []byte(`apiVersion: tekton.dev/v1
kind: Task
metadata:
  name: kaniko
  labels: {app: ci}
spec:
  steps:
    - name: build
      script: "chmod -R u+w /cache && build"
`),
	}
	got := Compare(files, []Live{live("Task", "kaniko", map[string]any{
		"metadata": map[string]any{"labels": map[string]any{"app": "ci"}},
		"spec":     map[string]any{"steps": []any{map[string]any{"name": "build", "script": "build"}}},
	})}, "cicd")
	if got.Compared != 1 || len(got.Differ) != 1 {
		t.Fatalf("got %+v", got)
	}
	if want := []string{"spec.steps[0].script"}; !reflect.DeepEqual(got.Differ[0].Paths, want) {
		t.Fatalf("paths %v, want %v", got.Differ[0].Paths, want)
	}
	if got.Differ[0].File != "k8s/cicd/tekton/task.yaml" {
		t.Fatalf("file %q", got.Differ[0].File)
	}
}

// The API server writes durations, CPU quantities and kustomize names back in
// another format; on 2026-11-30 five of eight differences were only that.
func TestCompareIgnoresFormatOnlyRewrites(t *testing.T) {
	files := map[string][]byte{
		"k8s/cicd/tekton/p.yaml": []byte(`kind: Pipeline
metadata: {name: p}
spec:
  timeout: 1h
  resources: {cpu: "1"}
  configMap: settings-abcde12345
`),
	}
	got := Compare(files, []Live{live("Pipeline", "p", map[string]any{
		"spec": map[string]any{"timeout": "1h0m0s", "resources": map[string]any{"cpu": "1000m"}, "configMap": "settings-zyxwv98765", "extra": "default"},
	})}, "cicd")
	if len(got.Differ) != 0 {
		t.Fatalf("differ %+v", got.Differ)
	}
}

// The 2026-11-30 hand reading also found objects on one side only: the S5
// Pipelines and Tasks in files but not in the cluster, and flex-query's and
// ci-finance's Pipelines in the cluster but in no infra file.
func TestCompareListsMissingAndUndefinedAndUnreadKinds(t *testing.T) {
	files := map[string][]byte{
		"k8s/cicd/a.yaml": []byte(`kind: Pipeline
metadata: {name: only-in-file}
spec: {}
---
kind: TriggerBinding
metadata: {name: tb}
---
kind: Task
metadata: {name: elsewhere, namespace: monitoring}
`),
		"k8s/cicd/broken.yaml": []byte("kind: [\n"),
	}
	got := Compare(files, []Live{live("Task", "only-in-cluster", map[string]any{})}, "cicd")
	if len(got.NotLive) != 1 || got.NotLive[0].Name != "only-in-file" {
		t.Fatalf("not live %+v", got.NotLive)
	}
	if len(got.NotInFile) != 1 || got.NotInFile[0].Name != "only-in-cluster" {
		t.Fatalf("not in file %+v", got.NotInFile)
	}
	if got.Unread["TriggerBinding"] != 1 || got.Compared != 1 {
		t.Fatalf("unread %v compared %d", got.Unread, got.Compared)
	}
	if !reflect.DeepEqual(got.Unparsed, []string{"k8s/cicd/broken.yaml"}) {
		t.Fatalf("unparsed %v", got.Unparsed)
	}
}

// The apply pipeline's actuation policy copy fell behind the platform's twice
// between 2026-11-19 and 2026-11-30 (#783, #819).
func TestComparePolicy(t *testing.T) {
	if p := ComparePolicy([]byte("a"), []byte("a"), nil); !p.Read || !p.Same {
		t.Fatalf("%+v", p)
	}
	if p := ComparePolicy([]byte("a"), []byte("b"), nil); !p.Read || p.Same || p.CicdSHA256 == p.PlatformSHA256 {
		t.Fatalf("%+v", p)
	}
}

// 2026-12-01, the first recorded PROD pass said the copies differ: the cicd
// copy held the same rules with older comments and another key order. Rules
// that decode the same are the same; the text is reported apart. Positive
// control: a changed value still differs.
func TestComparePolicyBySameRules(t *testing.T) {
	a := []byte("actions:\n  apply:\n    # old note\n    data: C\n    monitoring: B\n")
	b := []byte("actions:\n  apply:\n    monitoring: B\n    # wall: new note\n    data: C\n")
	if p := ComparePolicy(a, b, nil); !p.Same || p.TextSame {
		t.Fatalf("%+v", p)
	}
	c := []byte("actions:\n  apply:\n    data: B\n    monitoring: B\n")
	if p := ComparePolicy(a, c, nil); p.Same {
		t.Fatalf("%+v", p)
	}
}

// A record with nothing apart still carries its lists, empty, so a reading
// tells "read, none" from "not read".
func TestBodyCarriesCountsAndEmptyLists(t *testing.T) {
	r := Result{InfraCommit: strings.Repeat("a", 40), ReadAt: time.Date(2026, 12, 1, 15, 0, 0, 0, time.UTC), Compared: 3,
		Unread: map[string]int{}, Policy: Policy{Read: true, Same: true}}
	b := Body(r)
	if b["compared"] != 3 || b["differ_count"] != 0 || b["policy_same"] != true || b["read_at"] != "2026-12-01T15:00:00Z" {
		t.Fatalf("%v", b)
	}
	if l, ok := b["differ"].([]any); !ok || len(l) != 0 {
		t.Fatalf("differ %#v", b["differ"])
	}
}

// 2026-12-01, the first PROD pass: the unread counts went through
// json.Unmarshal as float64 and the ledger refused the record ("canon: only
// integers are allowed"). A body with counts in its lists encodes.
func TestBodyWithCountsIsCanonical(t *testing.T) {
	r := Result{InfraCommit: strings.Repeat("a", 40), ReadAt: time.Date(2026, 12, 1, 16, 38, 0, 0, time.UTC), Compared: 5,
		Unread: map[string]int{"EventListener": 1, "Role": 3}, Differ: []Differ{{Object: Object{Kind: "Pipeline", Name: "p"}, Paths: []string{"spec.tasks"}}},
		Policy: Policy{Read: true, Same: false, Error: ""}}
	if _, err := canon.Encode(Body(r)); err != nil {
		t.Fatal(err)
	}
}

// Only the YAML under k8s/cicd/ is read; scripts beside it are not manifests.
func TestWanted(t *testing.T) {
	for p, want := range map[string]bool{"k8s/cicd/x.yaml": true, "k8s/cicd/a/b.yml": true, "k8s/cicd/x.sh": false, "k8s/monitoring/x.yaml": false} {
		if Wanted(p) != want {
			t.Errorf("%s", p)
		}
	}
}

// 5-approvals/I22 (2026-12-05): cicd's actuation policy copy was several
// commits behind main and the hourly records said so to no one. The change
// turns drifted once when a pass is apart after a clean one, settled once when
// it is clean again, and read while nothing turns; the control is the hour
// after hour of the same drift, which reads read.
func TestChangeTurnsOnceAndSettles(t *testing.T) {
	clean := Result{Policy: Policy{Read: true, Same: true}}
	apart := Result{Policy: Policy{Read: true, Same: false}}
	stale := Result{Policy: Policy{Read: true, Same: true}, NotLive: []Object{{Kind: "CronJob", Name: "c"}}}
	cleanBody := map[string]any{"policy_same": true, "differ_count": json.Number("0"), "not_live_count": json.Number("0")}
	apartBody := map[string]any{"policy_same": false, "differ_count": json.Number("0"), "not_live_count": json.Number("0")}
	for name, c := range map[string]struct {
		r     Result
		last  map[string]any
		found bool
		want  string
	}{
		"first pass apart":       {apart, nil, false, ChangeDrifted},
		"first pass clean":       {clean, nil, false, ChangeRead},
		"turns apart":            {apart, cleanBody, true, ChangeDrifted},
		"a CronJob not live":     {stale, cleanBody, true, ChangeDrifted},
		"still apart (control)":  {apart, apartBody, true, ChangeRead},
		"settles":                {clean, apartBody, true, ChangeSettled},
		"still clean":            {clean, cleanBody, true, ChangeRead},
		"policy not read, apart": {Result{}, cleanBody, true, ChangeDrifted},
	} {
		if got := changeOf(c.r, c.last, c.found); got != c.want {
			t.Errorf("%s: %s, want %s", name, got, c.want)
		}
	}
	if b := bodyAs(apart, ChangeDrifted); b["change"] != ChangeDrifted {
		t.Fatalf("body change %v", b["change"])
	}
}
