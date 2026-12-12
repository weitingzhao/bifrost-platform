package evalreadings

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// CIFailedRunsDefinitionVersion is ci_failed_runs' own version.
const CIFailedRunsDefinitionVersion = "1"

// ciFailedRunReadings: failed runs per pipeline, each run once (2026-12-11,
// SDK audit m_01M9M6CR5E3MRY6K0QN295F3NB: ci_failures counts a run once per
// failed task, so its rows do not add up to the runs that failed, and it reads
// kind=ci only, so the landing pipeline was missing). Every pipeline that ran
// in the window has a row, zero when none of its runs failed. The landing
// pipeline (bifrost-land) is split by class: refused (the run carries a
// refusal: admission said no, the landing states such as rebase-conflict
// included) and other (it failed with no refusal: a task broke, a timeout).
// Cancelled runs are not failures (as ci_failures and Prometheus' cancelled
// status).
func ciFailedRunReadings(rows []eventlog.Row, w Window) []Reading {
	src := "event ledger pipeline_seen kind=ci and pipeline=" + landPipeline + ", latest fact per run uid, completed in window"
	d := def(src, "count of runs by pipeline, each run once: kind=ci runs with result Failed; "+landPipeline+" runs that carry a refusal (class refused) or else have result Failed (class other); cancelled runs (reason Cancelled*, StoppedRunFinally, PipelineRunCancelled) not counted; a pipeline that ran in the window and had no failed run reads 0; samples are the pipeline's runs in the window")
	d.Version = CIFailedRunsDefinitionVersion
	type key struct{ pipeline, class string }
	counts := map[key]int{}
	ran := map[string]int{}
	for _, r := range rows {
		b := r.Body
		p := str(b, "pipeline")
		land := p == landPipeline
		if !land && str(b, "kind") != "ci" {
			continue
		}
		done, ok := instant(b, "completed_at")
		if !ok || !in(done, w) {
			continue
		}
		ran[p]++
		if land {
			counts[key{p, "refused"}] += 0
			counts[key{p, "other"}] += 0
			switch {
			case str(b, "refusal") != "":
				counts[key{p, "refused"}]++
			case str(b, "result") == "Failed" && !cancelledRun(b):
				counts[key{p, "other"}]++
			}
			continue
		}
		counts[key{p, ""}] += 0
		if str(b, "result") == "Failed" && !cancelledRun(b) {
			counts[key{p, ""}]++
		}
	}
	if len(counts) == 0 {
		r := finish(Reading{Name: "ci_failed_runs", Unit: "count", Window: w, Definition: d,
			Note: "no CI or landing run completed in the window"}, false)
		return []Reading{r}
	}
	out := make([]Reading, 0, len(counts))
	for _, p := range sortedKeys(ran) {
		for _, class := range []string{"", "other", "refused"} {
			n, ok := counts[key{p, class}]
			if !ok {
				continue
			}
			labels := map[string]string{"pipeline": p}
			if class != "" {
				labels["class"] = class
			}
			r := finish(Reading{Name: "ci_failed_runs", Labels: labels, Value: count(n), Unit: "count",
				Samples: ran[p], Window: w, Definition: d}, false)
			out = append(out, r)
		}
	}
	return out
}
