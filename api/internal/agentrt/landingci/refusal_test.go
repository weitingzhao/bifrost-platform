package landingci

import (
	"context"
	"errors"
	"strings"
	"testing"
)

// land-b2fn4, 2026-12-09: the letter said only that no CI run succeeded, and
// the pusher spent 15 minutes finding code-health.
func TestRefusalDetailNamesTheFailedTasksAndWhy(t *testing.T) {
	run := failureObject("PipelineRun", "ci-platform-hgtc2", map[string]any{"conditions": succeeded("False", "Tasks Completed: 9 (Failed: 1)"),
		"childReferences": []any{map[string]any{"kind": "TaskRun", "name": "ch", "pipelineTaskName": "code-health"}}})
	task := failureObject("TaskRun", "ch", map[string]any{"conditions": succeeded("False", "exited with code 1"), "podName": "ch-pod",
		"steps": []any{map[string]any{"name": "scan", "container": "step-scan", "terminated": map[string]any{"exitCode": int64(1)}}}})
	c, _ := fakeClient(run, task)
	log := "console/src/a.ts:1: [state] an old hit\nnew since 0c3f4e0e5:\n  console/src/b.ts:7: [state] Ready to pull\n" +
		"code-health: hard-coded facts in Ops source increased (131 > baseline 130) in bifrost-platform\n" +
		"  [BETTER] raw colours in Console source 192 / 195\ncode-health: FAILED\n"
	c.Logs = func(context.Context, string, string) (string, error) { return log, nil }
	refused := "refused: no CI run of abc that counts succeeded; ci-platform-hgtc2"
	want := refused + ". Failed in ci-platform-hgtc2: code-health (console/src/b.ts:7: [state] Ready to pull | " +
		"code-health: hard-coded facts in Ops source increased (131 > baseline 130) in bifrost-platform)"
	if got := c.RefusalDetail(context.Background(), refused); got != want {
		t.Fatalf("got  %s\nwant %s", got, want)
	}

	// No line that says why: the last one. No log: the task alone.
	log = "step one\nstep two\n"
	if got := c.RefusalDetail(context.Background(), refused); !strings.HasSuffix(got, ": code-health (step two)") {
		t.Fatal(got)
	}
	c.Logs = func(context.Context, string, string) (string, error) { return "", errors.New("forbidden") }
	if got := c.RefusalDetail(context.Background(), refused); !strings.HasSuffix(got, ": code-health") {
		t.Fatal(got)
	}
}

// A refusal that names no run, or one that cannot be read, stays as it was.
func TestRefusalDetailLeavesOtherRefusalsAlone(t *testing.T) {
	c, _ := fakeClient()
	for _, refused := range []string{"refused: main kept moving", "refused: no CI run of abc that counts succeeded; ci-platform-zzzzz"} {
		if got := c.RefusalDetail(context.Background(), refused); got != refused {
			t.Errorf("%q became %q", refused, got)
		}
	}
}
