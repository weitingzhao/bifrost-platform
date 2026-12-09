package evidence

import (
	"encoding/json"
	"reflect"
	"strings"
	"testing"
	"time"
)

// Origin: 12-08, sdk-map-ui (task m_01M9C5TCQZYN81RTCXWX243QPJ): the ui-blocks
// probe tests run in platform CI as a record-only check, and their outcome is
// read per commit from the evidence row. A check's outcome is in the
// statement and not in the key: a red check fails nothing, and the same
// inputs with or without it are the same key.
func TestARunsChecksAreInItsStatementNotItsKey(t *testing.T) {
	t.Parallel()
	run := Run{Kind: "ci", Repo: "bifrost-platform", Run: "r", UID: "u", Pipeline: "bifrost-ci-platform",
		Result: "Succeeded", Reason: "Succeeded", CompletedAt: time.Unix(1700000000, 0),
		Inputs: []RepoAt{{Repo: "bifrost-platform", Commit: strings.Repeat("a", 40), Tree: strings.Repeat("c", 40)}}}
	plain, ok, err := RunEvidence(run)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	run.Checks = map[string]string{"ui-blocks-tests": "failed"}
	checked, ok, err := RunEvidence(run)
	if err != nil || !ok {
		t.Fatal(ok, err)
	}
	if checked.InputKey != plain.InputKey || checked.Result != EvidencePassed {
		t.Fatalf("key %s vs %s, result %s", checked.InputKey, plain.InputKey, checked.Result)
	}
	var st struct {
		Predicate struct {
			Checks map[string]string `json:"checks"`
		} `json:"predicate"`
	}
	if err := json.Unmarshal(checked.Statement, &st); err != nil {
		t.Fatal(err)
	}
	if !reflect.DeepEqual(st.Predicate.Checks, map[string]string{"ui-blocks-tests": "failed"}) {
		t.Fatalf("the statement's checks: %v", st.Predicate.Checks)
	}
	if strings.Contains(string(plain.Statement), `"checks"`) {
		t.Fatal("a run without checks wrote some")
	}
}
