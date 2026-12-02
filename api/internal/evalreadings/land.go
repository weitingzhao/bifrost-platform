package evalreadings

import (
	"sort"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Landing readings (the CI line, 2026-11-30): landing runs (pipeline
// bifrost-land) are a class of their own, apart from ci_run_* (see
// ciReadings). The landing pipeline's results reach the ledger through
// runfacts: outcome from 2026-11-18, refusal from 2026-11-21, rerun from
// landRerunSince; no run has carried trailers yet. A field no run of the
// window carries is unmeasured, not zero.

const landPipeline = "bifrost-land"

// landRerunSince is the first landing run whose pipeline_seen fact carries
// rerun.
var landRerunSince = time.Date(2026, 11, 30, 14, 9, 10, 0, time.UTC)

type landRun struct {
	repo     string
	seconds  float64
	outcome  string
	refusal  string
	rerun    string
	trailers string
	hasRerun bool
	hasTrail bool
}

// landRuns: the latest fact of each bifrost-land run that completed in the
// window.
func landRuns(rows []eventlog.Row, w Window) []landRun {
	var out []landRun
	for _, r := range rows {
		b := r.Body
		if str(b, "pipeline") != landPipeline {
			continue
		}
		started, ok1 := instant(b, "started_at")
		done, ok2 := instant(b, "completed_at")
		if !ok1 || !ok2 || !in(done, w) {
			continue
		}
		_, hasRerun := b["rerun"].(string)
		_, hasTrail := b["trailers"].(string)
		out = append(out, landRun{
			repo: str(b, "repo"), seconds: done.Sub(started).Seconds(),
			outcome: str(b, "outcome"), refusal: str(b, "refusal"),
			rerun: str(b, "rerun"), trailers: str(b, "trailers"),
			hasRerun: hasRerun, hasTrail: hasTrail,
		})
	}
	return out
}

// refusalReason is the part of a refusal before its first colon, or its first
// 40 characters when it has none: the kind of refusal, not its details.
func refusalReason(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.Index(s, ":"); i > 0 {
		return strings.TrimSpace(s[:i])
	}
	if r := []rune(s); len(r) > 40 {
		return string(r[:40])
	}
	return s
}

// trailersAdded says the run added trailers to the commit it landed. The
// pipeline writes none (or nothing) when it added none.
func trailersAdded(v string) bool {
	switch strings.TrimSpace(strings.ToLower(v)) {
	case "", "none", "0", "false", "no":
		return false
	}
	return true
}

func landReadings(rows []eventlog.Row, w Window) []Reading {
	src := "event ledger pipeline_seen pipeline=" + landPipeline + ", latest fact per run uid, completed in window"
	runs := landRuns(rows, w)
	var out []Reading

	// Run time per repository.
	byRepo := map[string][]float64{}
	for _, r := range runs {
		byRepo[r.repo] = append(byRepo[r.repo], r.seconds)
	}
	if len(byRepo) == 0 {
		out = append(out, finish(Reading{Name: "land_run_p50_seconds", Unit: "seconds", Window: w, Definition: def(src, "median of completed_at - started_at, by repo")}, true))
	}
	for _, repo := range sortedKeys(byRepo) {
		xs := byRepo[repo]
		out = append(out, finish(Reading{Name: "land_run_p50_seconds", Labels: map[string]string{"repo": repo}, Value: median(xs), Unit: "seconds", Samples: len(xs), Window: w, Definition: def(src, "median of completed_at - started_at, by repo")}, true))
	}

	// Outcomes; a refusal carries the kind of refusal.
	outcomes := map[string]int{}
	for _, r := range runs {
		o := r.outcome
		if o == "" {
			o = "unrecorded"
		}
		key := o
		if o == "refused" {
			key = o + "\x00" + refusalReason(r.refusal)
		}
		outcomes[key]++
	}
	odef := def(src, "runs by outcome (landed, refused, unrecorded when the run has none); refused by the part of refusal before its first colon")
	if len(outcomes) == 0 {
		r := finish(Reading{Name: "land_outcomes", Unit: "count", Window: w, Definition: odef}, false)
		out = append(out, r)
	}
	for _, key := range sortedKeys(outcomes) {
		l := map[string]string{"outcome": key}
		if o, reason, ok := strings.Cut(key, "\x00"); ok {
			l = map[string]string{"outcome": o, "reason": reason}
		}
		n := outcomes[key]
		out = append(out, finish(Reading{Name: "land_outcomes", Labels: l, Value: count(n), Unit: "count", Samples: n, Window: w, Definition: odef}, false))
	}

	// Reruns and trailers: only runs that carry the field are counted.
	reruns, trailed, withTrail := map[string]int{}, 0, 0
	for _, r := range runs {
		if r.hasRerun {
			v := r.rerun
			if v == "" {
				v = "none"
			}
			reruns[v]++
		}
		if r.hasTrail {
			withTrail++
			if trailersAdded(r.trailers) {
				trailed++
			}
		}
	}
	rdef := def(src, "runs that carry rerun, by its value (none, ran, skipped, own)")
	if len(reruns) == 0 {
		out = append(out, finish(Reading{Name: "land_reruns", Unit: "count", Window: w, Definition: rdef,
			Note: "no landing run of the window carries rerun; it is recorded from " + landRerunSince.Format(time.RFC3339)}, false))
	}
	for _, v := range sortedKeys(reruns) {
		n := reruns[v]
		out = append(out, finish(Reading{Name: "land_reruns", Labels: map[string]string{"rerun": v}, Value: count(n), Unit: "count", Samples: n, Window: w, Definition: rdef}, false))
	}
	tdef := def(src, "runs whose trailers result says it added trailers, among the runs that carry trailers")
	t := Reading{Name: "land_trailers_added", Value: count(trailed), Unit: "count", Samples: withTrail, Window: w, Definition: tdef}
	if withTrail == 0 {
		t.Note = "no landing run of the window carries trailers; none has carried them yet"
	}
	out = append(out, finish(t, false))
	return out
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	return keys
}
