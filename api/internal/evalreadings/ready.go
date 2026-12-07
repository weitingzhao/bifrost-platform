package evalreadings

import (
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The merge flow from ready/ to main (I39, asked by 10-cockpit): how long a
// push to ready/<name> takes to land, and how many landings wait at the
// window's end. A push to ready/ starts one landing run (bifrost-land), so
// the run's creation is the push and its landed completion is the commit
// reaching main.

// readyStale is how long a landing run with no completion is still counted as
// waiting; an older one is a run whose end was never recorded, not a queue.
const readyStale = 24 * time.Hour

// readyReadings: ready_to_main_p50_seconds (landed runs completed in window,
// completed_at - created_at, by repo and over all), ready_queue_length and
// ready_queue_oldest_seconds (landing runs created by the window's end and not
// completed then, by repo and over all). rows are pipeline_seen, latest fact
// per run uid.
func readyReadings(rows []eventlog.Row, w Window) []Reading {
	src := "event ledger pipeline_seen pipeline=" + landPipeline + ", latest fact per run uid"
	leads := map[string][]float64{}
	waiting := map[string][]float64{}
	for _, r := range rows {
		b := r.Body
		if str(b, "pipeline") != landPipeline {
			continue
		}
		created, ok := instant(b, "created_at")
		if !ok {
			continue
		}
		repo := str(b, "repo")
		done, finished := instant(b, "completed_at")
		if finished && in(done, w) && str(b, "outcome") == "landed" && !done.Before(created) {
			s := done.Sub(created).Seconds()
			leads[repo] = append(leads[repo], s)
			leads[AllPipelines] = append(leads[AllPipelines], s)
		}
		if !created.After(w.To) && (!finished || done.After(w.To)) && w.To.Sub(created) < readyStale {
			s := w.To.Sub(created).Seconds()
			waiting[repo] = append(waiting[repo], s)
			waiting[AllPipelines] = append(waiting[AllPipelines], s)
		}
	}
	leadDef := def(src, "median of completed_at - created_at of landing runs that landed, completed in window, by repo and over all (repo=all); a commit refused and pushed again is timed from its last push")
	queueDef := def(src, "landing runs created by the window's end and not completed then (created less than 24 hours before it), by repo and over all (repo=all)")
	oldestDef := def(src, "the longest wait at the window's end among the runs ready_queue_length counts, by repo and over all (repo=all)")
	note := "a run created before the window's start and still waiting is not read"

	var out []Reading
	out = append(out, finish(Reading{Name: "ready_to_main_p50_seconds", Labels: map[string]string{"repo": AllPipelines}, Value: median(leads[AllPipelines]),
		Unit: "seconds", Samples: len(leads[AllPipelines]), Window: w, Definition: leadDef}, true))
	for _, repo := range sortedKeys(leads) {
		if repo == AllPipelines {
			continue
		}
		xs := leads[repo]
		out = append(out, finish(Reading{Name: "ready_to_main_p50_seconds", Labels: map[string]string{"repo": repo}, Value: median(xs),
			Unit: "seconds", Samples: len(xs), Window: w, Definition: leadDef}, true))
	}

	all := waiting[AllPipelines]
	q := finish(Reading{Name: "ready_queue_length", Labels: map[string]string{"repo": AllPipelines}, Value: count(len(all)),
		Unit: "count", Samples: len(all), Window: w, Definition: queueDef, Note: note}, false)
	measuredZero(&q)
	out = append(out, q)
	oldest := finish(Reading{Name: "ready_queue_oldest_seconds", Labels: map[string]string{"repo": AllPipelines}, Value: maxOf(all),
		Unit: "seconds", Samples: len(all), Window: w, Definition: oldestDef, Note: note}, false)
	if len(all) == 0 {
		measuredZero(&oldest)
	}
	out = append(out, oldest)
	for _, repo := range sortedKeys(waiting) {
		if repo == AllPipelines {
			continue
		}
		xs := waiting[repo]
		out = append(out,
			finish(Reading{Name: "ready_queue_length", Labels: map[string]string{"repo": repo}, Value: count(len(xs)),
				Unit: "count", Samples: len(xs), Window: w, Definition: queueDef, Note: note}, false),
			finish(Reading{Name: "ready_queue_oldest_seconds", Labels: map[string]string{"repo": repo}, Value: maxOf(xs),
				Unit: "seconds", Samples: len(xs), Window: w, Definition: oldestDef, Note: note}, false))
	}
	return out
}

func maxOf(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	m := xs[0]
	for _, x := range xs[1:] {
		if x > m {
			m = x
		}
	}
	return &m
}
