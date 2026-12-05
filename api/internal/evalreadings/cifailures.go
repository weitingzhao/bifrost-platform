package evalreadings

import (
	"context"
	"sort"
	"strings"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// failedTaskUnrecorded labels a failed run the evidence ledger has no failed
// row with task names for (a land-* run writes none; neither does a run whose
// tasks did not say).
const failedTaskUnrecorded = "unrecorded"

// CIFailuresDefinitionVersion is ci_failures' own version.
// 2: a failed run with no failed tasks whose pipeline_seen reason is not
// Failed (a timeout, a cancel) is labelled reason:<reason>, not unrecorded.
// 3: a failed Go test a wall claims (blocks_as ci_red:<task>/<TestName>) is
// labelled <task>/<TestName>; the task only for failures no test wall claims.
// 4: a run whose every failed task had a step killed by a signal (exit code
// 255: a node drained under it) is labelled reason:killed, not its tasks.
const CIFailuresDefinitionVersion = "4"

// failedLabels names what a failed run failed on: its failed tasks from the
// evidence ledger; with none, reason:<reason> when the run ended for another
// reason than a failed task (the evidence ledger writes rows only for
// reason Failed: a timeout or a cancel is not evidence); else unrecorded.
func failedLabels(b map[string]any, tasksOf func(repo, uid string) ([]string, error)) []string {
	var tasks []string
	if tasksOf != nil {
		// A failed lookup leaves the run unrecorded rather than failing the readout.
		tasks, _ = tasksOf(str(b, "repo"), str(b, "uid"))
	}
	if len(tasks) > 0 {
		return tasks
	}
	if r := str(b, "reason"); r != "" && r != "Failed" {
		return []string{"reason:" + r}
	}
	return []string{failedTaskUnrecorded}
}

// cancelledRun says a run ended because it was cancelled or stopped
// (Tekton reasons Cancelled, CancelledRunFinally, StoppedRunFinally,
// PipelineRunCancelled): mostly a newer commit took its place, so no wall
// stopped anyone.
func cancelledRun(b map[string]any) bool {
	r := str(b, "reason")
	return strings.HasPrefix(r, "Cancelled") || r == "StoppedRunFinally" || r == "PipelineRunCancelled"
}

// FailedTasks is what the CI failure reading asks of the verification
// domain: the pipeline tasks a run failed on, as its evidence ledger row says
// (statement.predicate.failed_tasks), and the Go tests it failed
// (statement.predicate.failedTests); none when the ledger has no failed row
// for the run. The server lends it, reading through the evidence package; this
// package does not import another domain (codeguard domain walls).
type FailedTasks func(ctx context.Context, repo, uid string) (tasks, tests []string, err error)

// claimedTests are the "<task>/<TestName>" labels the map's blocks_as claims
// for ci_red: a wall that is one Go test inside a CI task (a codeguard test
// in test-api) names its blocks that way.
func claimedTests(m lawMap) map[string]bool {
	out := map[string]bool{}
	for label := range m.blocksAs {
		if l, ok := strings.CutPrefix(label, "ci_red:"); ok && strings.Contains(l, "/") {
			out[l] = true
		}
	}
	return out
}

// topTest is the top-level test of a failedTests name ("<import path>.<Test>"),
// "" for a package alone (it did not build or failed outside a test).
func topTest(name string) string {
	tail := name[strings.LastIndex(name, "/")+1:]
	i := strings.LastIndex(tail, ".")
	if i < 0 {
		return ""
	}
	return tail[i+1:]
}

// testLabels names what a failed run failed on, one wall per failure: a failed
// test whose "<task>/<TestName>" a wall claims is that label; the task itself
// is a label when any of its failure is claimed by no test wall (a test no wall
// claims, a package that did not build, or no test names at all). A run whose
// only failures are claimed tests is not counted against the task's own wall.
func testLabels(tasks, tests []string, claimed map[string]bool) []string {
	if len(claimed) == 0 || len(tests) == 0 {
		return tasks
	}
	var out []string
	seen := map[string]bool{}
	add := func(l string) {
		if !seen[l] {
			seen[l] = true
			out = append(out, l)
		}
	}
	for _, t := range tasks {
		rest := false
		for _, n := range tests {
			if top := topTest(n); top != "" && claimed[t+"/"+top] {
				add(t + "/" + top)
				continue
			}
			rest = true
		}
		if rest {
			add(t)
		}
	}
	return out
}

// labelledTasks is a run's labels for ci_failures and wall_blocks: the
// lookup's tasks and tests through testLabels with the map's claims.
func labelledTasks(ctx context.Context, lookup FailedTasks, claimed map[string]bool) func(repo, uid string) ([]string, error) {
	return func(repo, uid string) ([]string, error) {
		tasks, tests, err := lookup(ctx, repo, uid)
		if err != nil {
			return nil, err
		}
		return testLabels(tasks, tests, claimed), nil
	}
}

// ciFailureReadings: the failed kind=ci runs completed in the window, by
// pipeline and by the pipeline task that failed (the evidence row's
// statement.predicate.failed_tasks). The CI line asked on 2026-11-20 to tell
// guard tests that stopped a commit (test-api, code-health) apart from CI's
// own faults (ci-infra): a fall in ci_success_ratio was mostly the former.
// A run with two failed tasks counts under each.
func ciFailureReadings(rows []eventlog.Row, tasksOf func(repo, uid string) ([]string, error), w Window) []Reading {
	src := "event ledger pipeline_seen kind=ci result=Failed, completed in window; failed tasks from the evidence ledger row of the same run"
	d := def(src, "count of failed runs by pipeline and failed pipeline task, a failed Go test a wall claims (blocks_as ci_red:<task>/<TestName>) as <task>/<TestName> and the task only for failures no test wall claims; a run with no failed task row is labelled reason:<pipeline_seen reason> when that reason is not Failed (timeout, cancel), else unrecorded")
	d.Version = CIFailuresDefinitionVersion
	type key struct{ pipeline, task string }
	counts := map[key]int{}
	failed := 0
	for _, r := range rows {
		b := r.Body
		if str(b, "kind") != "ci" || str(b, "result") != "Failed" {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, w) {
			continue
		}
		failed++
		p := str(b, "pipeline")
		for _, t := range failedLabels(b, tasksOf) {
			counts[key{p, t}]++
		}
	}
	if failed == 0 {
		// pipeline_seen records every run: no failed run is a measured zero.
		r := Reading{Name: "ci_failures", Unit: "count", Window: w, Definition: d}
		r = finish(r, false)
		measuredZero(&r)
		return []Reading{r}
	}
	keys := make([]key, 0, len(counts))
	for k := range counts {
		keys = append(keys, k)
	}
	sort.Slice(keys, func(i, j int) bool {
		if keys[i].pipeline != keys[j].pipeline {
			return keys[i].pipeline < keys[j].pipeline
		}
		return keys[i].task < keys[j].task
	})
	out := make([]Reading, 0, len(keys))
	for _, k := range keys {
		v := float64(counts[k])
		out = append(out, finish(Reading{Name: "ci_failures", Labels: map[string]string{"pipeline": k.pipeline, "failed_task": k.task},
			Value: &v, Unit: "count", Samples: counts[k], Window: w, Definition: d}, false))
	}
	return out
}
