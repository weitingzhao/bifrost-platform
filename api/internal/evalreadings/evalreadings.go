// Package evalreadings is the evaluation readout: GET /api/v1/readings/evaluation.
//
// lands: LAW-8.3 kind: answer
//
// LAW-8: the numbers an evaluation uses come only from the
// system. Each number here is computed from records that are kept (the event
// ledger, read only through its declared read shape: eventlog.ReadShape) or
// from Prometheus recording rules, over a window that has already closed, so
// the same window read on any day gives the same value. Every reading carries
// its definition version, window, sample count and source. A number with no
// records is "unmeasured"; one with fewer samples than its floor is "too_few"
// and gives no percentile. The lines being measured only write their raw
// records; the medians and ratios are computed here (the metrics line,
// coordination domain), never by the line they describe.
//
// Origin: the coordinator's daily brief computed its numbers with ad-hoc
// scripts (shared notes benchmark/), and on 2026-11-19 none of
// the evaluation results came from the system (LAW-8). Raw-record audit and
// the choices behind this package: shared notes metrics/
// eval-readout-step1-records-2026-11-20.md and eval-readout-options-2026-11-20.md.
//
// Read-only: one read-only transaction per request, no cluster listing
// (incident #63). It stores nothing.
package evalreadings

import (
	"context"
	"fmt"
	"math"
	"sort"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// DefinitionVersion is the version of every definition in this file. Raise it
// when a definition changes meaning; old and new are then reported apart and an
// old window is never recomputed under the new definition.
const DefinitionVersion = "1"

// RatioMinSamples is the fewest runs a success ratio is given from: below it
// one run moves the ratio by more than a fifth, and the reading is too_few.
// The value, when given, is computed as before.
const RatioMinSamples = 5

// promRetention is how long Prometheus keeps samples (retention in
// k8s/monitoring/values-kube-prometheus.yaml). A window that starts earlier is
// partly gone there: its Prometheus readings are unmeasured, not a count of
// what is left.
const promRetention = 10 * 24 * time.Hour

// promNow is the clock the retention check reads; tests set it.
var promNow = time.Now

// outsideRetention: w is longer than Prometheus keeps, or starts before the
// oldest sample it still has.
func outsideRetention(w Window) bool {
	return w.To.Sub(w.From) > promRetention || w.From.Before(promNow().Add(-promRetention))
}

// Zone is where a day starts and ends: the Owner's zone.
var Zone = func() *time.Location {
	loc, err := time.LoadLocation("America/Chicago")
	if err != nil {
		return time.UTC
	}
	return loc
}()

// Status of a reading.
const (
	StatusOK         = "ok"
	StatusTooFew     = "too_few"
	StatusUnmeasured = "unmeasured"
)

// Window is a closed span: [From, To).
type Window struct {
	From time.Time `json:"from"`
	To   time.Time `json:"to"`
	Days int       `json:"days"`
	Zone string    `json:"zone"`
}

// ClosedWindow is the last `days` whole days in Zone that ended before now.
func ClosedWindow(now time.Time, days int) Window {
	n := now.In(Zone)
	to := time.Date(n.Year(), n.Month(), n.Day(), 0, 0, 0, 0, Zone)
	from := to.AddDate(0, 0, -days)
	return Window{From: from.UTC(), To: to.UTC(), Days: days, Zone: Zone.String()}
}

// Definition is how a reading is computed.
type Definition struct {
	Version string `json:"version"`
	Source  string `json:"source"`
	Rule    string `json:"rule"`
	Code    string `json:"code"`
	// Counts says what a law scan's number is: CountsStock (what main holds)
	// or CountsFlow (hits on the commits of the window); empty elsewhere.
	Counts string `json:"counts,omitempty"`
	// Means (one plain sentence: what the number tells a person) and
	// Category (where it sorts under its domain) come from readingMeanings,
	// which each domain's line fills for its own readings; empty when it has not.
	Means    string `json:"means,omitempty"`
	Category string `json:"category,omitempty"`
	// bySeat: the reading puts sessions on seats by the roster and its
	// successions (seathistory.go).
	bySeat bool
}

// The values of Definition.Counts.
const (
	CountsStock = "stock"
	CountsFlow  = "flow"
)

// Reading is one number.
type Reading struct {
	Name       string            `json:"name"`
	Labels     map[string]string `json:"labels,omitempty"`
	Value      *float64          `json:"value"`
	Unit       string            `json:"unit"`
	Status     string            `json:"status"`
	Samples    int               `json:"samples"`
	MinSamples int               `json:"min_samples"`
	Window     Window            `json:"window"`
	Definition Definition        `json:"definition"`
	Provenance string            `json:"provenance"`
	Note       string            `json:"note,omitempty"`
	// OwnerDomain is the domain whose thing the reading measures
	// (readingOwners), set on what the route answers.
	OwnerDomain string `json:"owner_domain,omitempty"`

	// Goal is the target a ledger standard sets this row; nil when none does.
	*Goal
}

// Sample is one Prometheus sample: its labels and value.
type Sample struct {
	Labels map[string]string
	Value  float64
}

// notePromUnreachable is the note of a Prometheus reading computed without Prometheus.
const notePromUnreachable = "Prometheus is not reachable from this platform"

// Prom runs an instant PromQL query. nil means Prometheus is not reachable
// from this platform; the Prometheus readings are then unmeasured.
type Prom func(ctx context.Context, expr string) ([]Sample, error)

// coverageInterval is how often bifrost_metrics:coverage_ratio is recorded
// (interval: 5m in k8s/monitoring/bifrost-metrics-coverage-rules.yaml).
const coverageInterval = 5 * time.Minute

// MinSamples is the floor under which a median is not given.
const MinSamples = 10

const code = "api/internal/evalreadings/evalreadings.go"

func ratio(num, den int) *float64 {
	if den == 0 {
		return nil
	}
	v := float64(num) / float64(den)
	return &v
}

func count(n int) *float64 { v := float64(n); return &v }

// finish sets status from the value and samples: a percentile with fewer
// samples than its floor is dropped.
func finish(r Reading, percentile bool) Reading {
	r.Provenance = "system"
	if r.MinSamples == 0 && percentile {
		r.MinSamples = MinSamples
	}
	switch {
	case r.Samples == 0:
		r.Status, r.Value = StatusUnmeasured, nil
	case r.MinSamples > 0 && r.Samples < r.MinSamples:
		r.Status, r.Value = StatusTooFew, nil
	case r.Value == nil:
		r.Status = StatusUnmeasured
	default:
		r.Status = StatusOK
		v := math.Round(*r.Value*1000) / 1000
		r.Value = &v
	}
	return r
}

// measuredZero turns an empty count into 0: for a count whose records are
// kept (the source writes every event), nothing in the window is a measured
// zero, not missing records.
func measuredZero(r *Reading) {
	if r.Samples == 0 {
		v := 0.0
		r.Value, r.Status = &v, StatusOK
	}
}

func def(source, rule string) Definition {
	return Definition{Version: DefinitionVersion, Source: source, Rule: rule, Code: code}
}

// Lookups are what the readout asks of the rest of the process; a nil one
// leaves its readings unmeasured or unknown. Tasks names a failed CI run's
// failed tasks; Read is a commit's message (sessions and Work ids); DomainOf a
// session's domain; MapStatus the map's kept status document (GET
// /catalog/status), for the law landing readings.
type Lookups struct {
	// Cache, when set, keeps the readouts of every reader given it.
	Cache     *Cache
	Tasks     FailedTasks
	Read      CommitMessage
	DomainOf  DomainOf
	MapStatus func() ([]byte, error)
	// Commits, Files, PathOwner and SeatDomains are for the
	// line_out_of_domain readings: the agent commits (lineage), a commit's
	// changed paths (delivery's Gitea read), a path's owner (the map) and a
	// session's domains (the roster).
	Commits     AgentCommits
	Files       CommitFiles
	PathOwner   PathOwner
	SeatDomains SeatDomains
	// SeatsRead says whether the roster's successions, which DomainOf,
	// SeatDomains and Auditors go by, have been read since the process
	// started; nil: they are.
	SeatsRead func() bool
	// LedgerWaits is the ledger's waits at an instant (ledger.Routes.
	// StructureAt), for ledger_wait_cycles and ledger_waits_unowned.
	LedgerWaits LedgerWaits
	// Auditors are the threads that sit the audit's seat now or sat it
	// before, for audit_conclusions.
	Auditors Auditors
	// D10 reads the D10 status (ReadD10), for maturity_level's m4_d10 and
	// the tree's d10 cap; nil leaves both unread.
	D10 D10Read
	// UnitInstalls is verification's read of the unit runs, for ci_unit_install_*;
	// nil leaves them unmeasured.
	UnitInstalls UnitInstalls
	// Targets reads the ledger's standards bound to readings, for each row's
	// target and met; nil leaves every row without.
	Targets Targets
}

// Compute returns every reading of the window. db nil leaves the ledger
// readings unmeasured; prom nil leaves the Prometheus readings unmeasured.
func Compute(ctx context.Context, db eventlog.DB, prom Prom, lk Lookups, w Window) ([]Reading, error) {
	// Asked before anything is computed: read later, part of the sessions
	// would already be on no seat.
	seatsRead := lk.SeatsRead == nil || lk.SeatsRead()
	// The Prometheus readings do not wait for the ledger: both run at once.
	var promOut []Reading
	promDone := make(chan struct{})
	safego.Go("evalreadings.promGroups", func() {
		defer close(promDone)
		t := time.Now()
		promOut = promGroups(ctx, prom, w)
		promOut = append(promOut, mcpLineReadings(ctx, prom, memoDomains(lk.DomainOf), w)...)
		if st := statsOf(ctx); st != nil {
			st.prom.Store(int64(time.Since(t)))
		}
	})
	ledgerStart := time.Now()
	var out []Reading
	if db != nil {
		rs, err := ledgerReadings(ctx, db, lk, w)
		if err != nil {
			<-promDone
			return nil, err
		}
		out = append(out, rs...)
		list := func(ctx context.Context, f actionrecord.Filter) ([]actionrecord.Record, bool, error) {
			return actionrecord.List(ctx, db, f)
		}
		out = append(out, agentActionReadings(ctx, list, w)...)
	} else {
		installs, _ := (ledgerSource{}).unitInstallReadings(w)
		installByName := map[string]Reading{}
		for _, r := range installs {
			installByName[r.Name] = r
		}
		for _, name := range append([]string{"ci_unit_install_p50_seconds", "ci_unit_shared_tree_hit_ratio", "ci_unit_install_errors", "ci_run_p50_seconds", "delivery_success_ratio", "owner_actions", "owner_wait_p50_seconds", "prod_deploys", "main_to_prod_p50_seconds", "stg_deploys", "main_to_stg_p50_seconds", "prod_deploys_by_repo", "stg_deploys_by_repo", "main_advances", "ready_to_main_p50_seconds", "ready_queue_length", "ready_queue_oldest_seconds", "agent_actions", "action_rollback_declared_ratio", "ci_failures", "ci_failed_runs", "wall_blocks", "prod_wait_minutes", "guard_blocks", "checkup_coverage", "law_scan_debt", "law_scan_origin", "law_scan_label", "law_scan_clause_refs", "law_scan_words", "law_scan_owner_law", "law_scan_ui_skill_ungenerated", "law_scan_ui_api_direct", "law_scan_ui_api_imports", "law_scan_ui_layer_inverted", "law_scan_ui_layer_unset", "law_scan_ui_layer_order", "law_scan_ui_hardcoded_ids", "law_scan_ui_block_lacks", "law_scan_ui_block_asks_guessed", "law_scan_ui_block_standard", "law_scan_ui_routes_no_block", "law_scan_ui_events_unseen", "law_scan_ui_events_off_register", "law_scan_ui_readings_no_block", "law_scan_ui_routes_no_tool", "law_scan_ui_blocks_no_summary", "law_scan_ui_skills_dangling", "law_scan_ui_code_copied", "law_scan_ui_api_copied", "law_scan_ui_page_logic", "law_scan_ui_ledger_counts", "ask_answer_p50_seconds", "ask_answer_max_seconds", "ask_open_over_4h", "domain_edge_letters", "domain_edge_work_orders", "domain_edge_controller_letters", "domain_edge_open_asks", "domain_edge_open_ask_oldest_seconds", "ui_stable_moves", "ui_stable_blocks", "ui_stable_lag_p50_seconds", "land_run_p50_seconds", "land_outcomes", "land_reruns", "land_trailers_added", "line_ci_success_ratio", "line_owner_asks", "line_owner_wait_p50_seconds", "line_owner_daily_cards", "owner_thread_messages", "review_age_days", "line_rollbacks", "line_guard_blocks", "guard_hints", "progress_reply_no_brief_ratio", "ci_reply_no_brief_ratio", "ci_reask_15m", "guard_hint_adoption_ratio", "ledger_wait_cycles", "ledger_waits_unowned", "audit_conclusions", "ledger_shipped_verifying", "ledger_verify_overdue", "maturity_level", "buffer_verify_overdue", "buffer_backlog_items", "buffer_backlog_wait_p50_hours", "buffer_backlog_wait_max_hours", "capability_misses", "law_blocks", "law_wait_minutes", "law_wait_minutes_total", "wall_tier_mismatch", "probe_hits", "probe_misses", "line_out_of_domain", "line_out_of_domain_test_doc", "line_out_of_domain_commits", "line_out_of_domain_shared", "line_out_of_domain_unknown_commits", "line_unknown_share", "law_landing_ratio", "law_landing_eta_days", "law_landings_added", "law_landing_by_domain", "server_assembly_bypass", "post_release_fixes", "post_release_rework", "lane_commits", "lane_last_commit_age_days", "plan_nodes_done", "plan_steps", "plan_step_stuck_days", "plan_round_progress", "plan_round_eta_days", "map_off_map", "map_unreviewed"}, mapCheckNames()...) {
			r := Reading{Name: name, Window: w}
			if install, ok := installByName[name]; ok {
				r = install
			}
			r.Note = "the event ledger is not connected on this platform"
			out = append(out, finish(r, false))
		}
	}
	if st := statsOf(ctx); st != nil {
		st.ledger.Store(int64(time.Since(ledgerStart)))
	}
	<-promDone
	out = append(out, promOut...)
	out = append(out, unmeasured(w)...)
	if !seatsRead {
		out = withoutSeats(ctx, out)
	}
	return out, nil
}

// promGroups runs the Prometheus-backed readings at the same time and keeps
// their order. Run one after another, a 7-day window's queries took most of
// the handler's 15 seconds (2026-11-20: eight subqueries over 7 days each).
func promGroups(ctx context.Context, prom Prom, w Window) []Reading {
	groups := []func(context.Context, Prom, Window) []Reading{
		promReadings, promGapReadings, coverageByNamespaceReadings, catalogDomainReadings, ciQueueReadings, busEventReadings, busOutageReadings, alertActivationReadings, mcpToolReadings, skillCallReadings, viewReadings, computeReadings, catalogP95, readoutErrors,
	}
	res := make([][]Reading, len(groups))
	var wg sync.WaitGroup
	for i, g := range groups {
		wg.Add(1)
		safego.Go("evalreadings.prom", func() {
			defer wg.Done()
			res[i] = g(ctx, prom, w)
		})
	}
	wg.Wait()
	var out []Reading
	for _, r := range res {
		out = append(out, r...)
	}
	return out
}

// unmeasured are the readings the first version names but has no records for.
func unmeasured(w Window) []Reading {
	return []Reading{
		finish(Reading{Name: "auto_mode_denials", Unit: "count", Window: w, Definition: def("none", "the auto-mode classifier has no hook that records a refusal"),
			Note: "no record: the classifier's refusals reach no hook"}, false),
	}
}

// The coverage record started on 2026-11-20 (#659); before that there are no samples.
// promReadings are the Prometheus recording rules that are archived readings.
// Prometheus keeps 10 days, so a window longer than that is unmeasured.
func promReadings(ctx context.Context, prom Prom, w Window) []Reading {
	const name = "metric_coverage_ratio"
	d := def("Prometheus recording rule bifrost_metrics:coverage_ratio (k8s/monitoring/bifrost-metrics-coverage-rules.yaml)",
		"avg_over_time of the 5-minute record over the window, by scope")
	if prom == nil {
		return []Reading{finish(Reading{Name: name, Window: w, Definition: d, Note: notePromUnreachable}, false)}
	}
	if outsideRetention(w) {
		return []Reading{finish(Reading{Name: name, Window: w, Definition: d, Note: "Prometheus keeps 10 days"}, false)}
	}
	span := int(w.To.Sub(w.From).Seconds())
	expr := fmt.Sprintf("avg_over_time(bifrost_metrics:coverage_ratio[%ds] @ %d)", span, w.To.Unix())
	samples := fmt.Sprintf("count_over_time(bifrost_metrics:coverage_ratio[%ds] @ %d)", span, w.To.Unix())
	vals, err := prom(ctx, expr)
	if err != nil {
		return []Reading{finish(Reading{Name: name, Window: w, Definition: d, Note: "Prometheus query failed: " + err.Error()}, false)}
	}
	ns, _ := prom(ctx, samples)
	n := map[string]int{}
	for _, s := range ns {
		n[s.Labels["scope"]] = int(s.Value)
	}
	if len(vals) == 0 {
		return []Reading{finish(Reading{Name: name, Window: w, Definition: d, Note: "no samples of the record in the window"}, false)}
	}
	sort.Slice(vals, func(i, j int) bool { return vals[i].Labels["scope"] < vals[j].Labels["scope"] })
	// An average over a window the record covers only in part is not the
	// window's: below 90% of the samples the 5-minute record gives over the
	// window, the reading is too_few (2026-11-20: the first read had 1 sample
	// in a 7-day window, because the record started that morning).
	floor := int(0.9 * float64(span) / coverageInterval.Seconds())
	var out []Reading
	for _, s := range vals {
		v := s.Value
		scope := s.Labels["scope"]
		r := Reading{Name: name, Labels: map[string]string{"scope": scope}, Value: &v, Unit: "ratio", Samples: n[scope], MinSamples: floor, Window: w, Definition: d}
		r = finish(r, false)
		if r.Status == StatusOK && r.Samples < floor {
			r.Status, r.Value = StatusTooFew, nil
			r.Note = "the record covers too little of the window"
		}
		out = append(out, r)
	}
	return out
}

// QueueDefinitionVersion is the CI queue reading's own version. 2 (the CI line,
// 2026-11-20): the wait between a pod's creation and its start (scheduling,
// node, image pull) from kube-state-metrics, a run's queue being the longest
// wait of its pods. Version 1, created_at -> started_at of the PipelineRun,
// was only the controller taking the run and read 0 seconds on PROD.
// 3 (the CI line, 2026-12-06): the same wait, read a day at a time and each
// pod's series collapsed first; version 2 read unmeasured on PROD for every
// window (the 7-day query timed out, and a pod with two kube_pod_created
// series broke the subtraction even for one day).
const QueueDefinitionVersion = "3"

// ciQueueRuns is each run's queue over one slice of the window: a pod's
// creation and start times are constant gauges, so their max_over_time gives
// every pod the slice saw without a subquery (a 7-day subquery timed out on
// PROD, 2026-11-20). Each side is collapsed to one series per pod first: a pod
// kube-state-metrics reported twice (a restart) made the subtraction fail with
// duplicate series (PROD, 2026-12-06). A pod is named <run>-<task>-pod, a run
// <prefix>-<5 characters>.
func ciQueueRuns(span int, at int64) string {
	sel := `{namespace="cicd",pod=~"(ci-[a-z]+|land)-.*"}`
	wait := fmt.Sprintf("max by (namespace,pod) (max_over_time(kube_pod_start_time%s[%ds] @ %d)) - on(namespace,pod) max by (namespace,pod) (max_over_time(kube_pod_created%s[%ds] @ %d))", sel, span, at, sel, span, at)
	return fmt.Sprintf(`max by (prefix, run) (label_replace(label_replace(%s, "run", "$1", "pod", "((ci-[a-z]+|land)-[a-z0-9]{5}).*"), "prefix", "$1", "pod", "(ci-[a-z]+|land)-.*"))`, wait)
}

// ciQueueReadings: the median and the 90th percentile of the runs' queues by
// run prefix (ci-platform, ci-infra, land, ...). The wait a landing spends
// behind the one before it is inside its steps and not counted. Prometheus
// keeps 10 days.
func ciQueueReadings(ctx context.Context, prom Prom, w Window) []Reading {
	base := func(name, stat string) Reading {
		d := def("Prometheus kube-state-metrics kube_pod_start_time - kube_pod_created, namespace cicd, pods of ci-* and land-* runs",
			stat+" over the window's runs of (the longest pod creation-to-start wait of the run), by run prefix, and over every run (run_prefix=all)")
		d.Version = QueueDefinitionVersion
		return Reading{Name: name, Unit: "seconds", Window: w, Definition: d}
	}
	p50, p90 := base("ci_queue_p50_seconds", "median"), base("ci_queue_p90_seconds", "90th percentile")
	none := func(note string) []Reading {
		p50.Note, p90.Note = note, note
		return []Reading{finish(p50, true), finish(p90, true)}
	}
	if prom == nil {
		return none(notePromUnreachable)
	}
	if outsideRetention(w) {
		return none("Prometheus keeps 10 days")
	}
	// One query per day of the window, run side by side: a day is about 12,700
	// CI pods and answers in about a second, seven days at once passed the
	// client's 10 seconds (PROD, 2026-12-06). A run whose pods fall in two days
	// is kept once, at its longest wait. The quantiles and the count per prefix
	// are taken here; they interpolate as Prometheus' quantile does.
	runs, err := ciQueueSlices(ctx, prom, w)
	if err != nil {
		return none("Prometheus query failed: " + err.Error())
	}
	waits := map[string][]float64{}
	var all []float64
	for k, v := range runs {
		waits[k.prefix] = append(waits[k.prefix], v)
		all = append(all, v)
	}
	if len(all) == 0 {
		return none("no CI pod in the window")
	}
	prefixes := make([]string, 0, len(waits))
	for p := range waits {
		prefixes = append(prefixes, p)
	}
	sort.Strings(prefixes)
	prefixes = append([]string{AllPipelines}, prefixes...)
	waits[AllPipelines] = all
	var out []Reading
	for _, q := range []struct {
		base Reading
		at   float64
	}{{p50, 0.5}, {p90, 0.9}} {
		for _, p := range prefixes {
			r := q.base
			r.Labels = map[string]string{"run_prefix": p}
			r.Value, r.Samples = percentile(waits[p], q.at), len(waits[p])
			out = append(out, finish(r, true))
		}
	}
	return out
}

// percentile is percentile_cont(q): linear between the two values around it.
func percentile(xs []float64, q float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	at := q * float64(len(s)-1)
	i := int(at)
	v := s[i]
	if i+1 < len(s) {
		v += (s[i+1] - s[i]) * (at - float64(i))
	}
	return &v
}

type queueRun struct{ prefix, run string }

// queueSlice is the longest span one queue query reads.
const queueSlice = 24 * time.Hour

// ciQueueSlices reads each run's wait a day at a time, the window's days side
// by side, and keeps each run once at its longest wait. Any slice failing fails
// the reading: a median over part of the window is not the window's.
func ciQueueSlices(ctx context.Context, prom Prom, w Window) (map[queueRun]float64, error) {
	type answer struct {
		samples []Sample
		err     error
	}
	var ends []time.Time
	for at := w.To; at.After(w.From); at = at.Add(-queueSlice) {
		ends = append(ends, at)
	}
	answers := make([]answer, len(ends))
	var wg sync.WaitGroup
	for i, at := range ends {
		span := queueSlice
		if from := at.Add(-queueSlice); from.Before(w.From) {
			span = at.Sub(w.From)
		}
		// A slice that panics (safego recovers it) keeps this error, so the
		// reading fails instead of reading part of the window.
		answers[i] = answer{err: fmt.Errorf("the queue query for the day ending %s did not answer", at.Format(time.RFC3339))}
		wg.Add(1)
		safego.Go("evalreadings.queueSlice", func() {
			defer wg.Done()
			s, err := prom(ctx, ciQueueRuns(int(span.Seconds()), at.Unix()))
			answers[i] = answer{s, err}
		})
	}
	wg.Wait()
	runs := map[queueRun]float64{}
	for _, a := range answers {
		if a.err != nil {
			return nil, a.err
		}
		for _, r := range a.samples {
			p := r.Labels["prefix"]
			if p == "" {
				continue
			}
			k := queueRun{p, r.Labels["run"]}
			if v, ok := runs[k]; !ok || r.Value > v {
				runs[k] = r.Value
			}
		}
	}
	return runs, nil
}
