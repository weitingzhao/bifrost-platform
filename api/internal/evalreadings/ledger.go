package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The ledger readings. The ledger is read only through eventlog's functions
// (LatestByKey, OfType): this package writes no SQL on it, and the medians
// and ratios are computed here.

func ledgerReadings(ctx context.Context, db eventlog.DB, lk Lookups, w Window) ([]Reading, error) {
	ctx = withSessionDeadline(ctx, time.Now().Add(sessionReadBudget))
	memo := memoOf(ctx, w)
	src := ledgerSource{
		latestByKey: memo.latestByKey(func(typ, key string, since time.Time) ([]eventlog.Row, error) {
			return readTx(ctx, db, func(tx pgx.Tx) ([]eventlog.Row, error) { return eventlog.LatestByKey(ctx, tx, typ, key, since) })
		}),
		ofType: memo.ofType(func(typ string, from, to time.Time) ([]eventlog.Row, error) {
			return readTx(ctx, db, func(tx pgx.Tx) ([]eventlog.Row, error) { return eventlog.OfType(ctx, tx, typ, from, to) })
		}),
	}
	src.asks = func(from, to time.Time) ([]askRow, error) {
		return readTx(ctx, db, func(tx pgx.Tx) ([]askRow, error) { return readAsks(ctx, tx, from, to) })
	}
	if lk.UnitInstalls != nil {
		src.unitInstalls = func(from, to time.Time) ([]unitInstallRow, error) {
			return readTx(ctx, db, func(tx pgx.Tx) ([]unitInstallRow, error) { return lk.UnitInstalls(ctx, tx, from, to) })
		}
	}
	src.letters = func(from, to time.Time) ([]letterRow, error) {
		return readTx(ctx, db, func(tx pgx.Tx) ([]letterRow, error) { return readLetters(ctx, tx, from, to) })
	}
	src.plan = memo.planSteps(func(to time.Time) ([]planStep, error) {
		return readTx(ctx, db, func(tx pgx.Tx) ([]planStep, error) { return readPlan(ctx, tx, to) })
	})
	src.ownerAsks = func(from, to time.Time) ([]ownerAsk, error) {
		return readTx(ctx, db, func(tx pgx.Tx) ([]ownerAsk, error) { return readOwnerAsks(ctx, tx, from, to) })
	}
	src.transcripts = memo.transcripts(func() (map[string]string, error) {
		return readTx(ctx, db, func(tx pgx.Tx) (map[string]string, error) { return eventlog.TranscriptThreads(ctx, tx) })
	})
	src.ctx, src.read, src.domainOf, src.mapStatus = ctx, lk.Read, memoDomains(lk.DomainOf), lk.MapStatus
	src.agentCommits, src.commitFiles, src.pathOwner, src.seatDomains = lk.Commits, lk.Files, lk.PathOwner, lk.SeatDomains
	src.ledgerWaits = lk.LedgerWaits
	src.auditors = lk.Auditors
	src.actions = func(ctx context.Context, f actionrecord.Filter) ([]actionrecord.Record, bool, error) {
		return actionrecord.List(ctx, db, f)
	}
	src.d10 = lk.D10
	src.auditConclusions = func(who []string, to time.Time) ([]auditConclusionRow, error) {
		return readTx(ctx, db, func(tx pgx.Tx) ([]auditConclusionRow, error) { return readAuditConclusions(ctx, tx, who, to) })
	}
	if lk.Tasks != nil {
		m, _ := src.readMapLaws()
		src.tasks = labelledTasks(ctx, lk.Tasks, claimedTests(m))
	}
	return src.readings(w)
}

// readTx runs one read in its own read-only transaction and gives the
// connection back when it returns. A readout used to hold one transaction
// for its whole computation, Gitea reads included; STG's pool has two
// connections (runtimedb.maxConns), so two readouts at once held both idle
// in transaction and the rest of the platform there waited on the pool.
// The windows read are closed, so reads need no shared snapshot.
func readTx[T any](ctx context.Context, db eventlog.DB, read func(pgx.Tx) (T, error)) (T, error) {
	var zero T
	tx, err := db.BeginTx(ctx, pgx.TxOptions{AccessMode: pgx.ReadOnly})
	if err != nil {
		return zero, err
	}
	defer func() { _ = tx.Rollback(ctx) }()
	return read(tx)
}

// ledgerSource is what the readings ask of the ledger; tests give it rows.
type ledgerSource struct {
	latestByKey func(typ, key string, since time.Time) ([]eventlog.Row, error)
	ofType      func(typ string, from, to time.Time) ([]eventlog.Row, error)
	// tasks reads a failed run's tasks for the CI failure reading; nil leaves
	// every failed run's task unrecorded.
	tasks func(repo, uid string) ([]string, error)
	// asks reads the asks between seats and their answers; nil leaves the
	// ask readings unmeasured.
	asks func(from, to time.Time) ([]askRow, error)
	// unitInstalls reads completed units' installation records; nil leaves
	// the installation readings unmeasured.
	unitInstalls func(from, to time.Time) ([]unitInstallRow, error)
	// letters are the letters between seats (domain_edge_*); nil leaves
	// those readings unmeasured.
	letters func(from, to time.Time) ([]letterRow, error)
	// ctx and read name a commit's session for wall_blocks; read nil leaves
	// every seat unknown.
	ctx  context.Context
	read CommitMessage
	// plan reads the plan tree's steps before a time; ownerAsks the asks to
	// the Owner; domainOf a session's domain. nil leaves their readings
	// unmeasured (domainOf nil: every line unknown).
	plan      func(to time.Time) ([]planStep, error)
	ownerAsks func(from, to time.Time) ([]ownerAsk, error)
	domainOf  DomainOf
	// transcripts maps a Claude Code transcript id to its sidebar thread; nil
	// leaves every guard refusal's line unknown.
	transcripts func() (map[string]string, error)
	// mapStatus is the map's kept status document; nil leaves the law
	// landing readings unmeasured.
	mapStatus func() ([]byte, error)
	// agentCommits, commitFiles, pathOwner and seatDomains feed the
	// line_out_of_domain readings; any nil leaves them unmeasured.
	agentCommits AgentCommits
	commitFiles  CommitFiles
	pathOwner    PathOwner
	seatDomains  SeatDomains
	// ledgerWaits reads the ledger's waits at an instant; nil leaves the
	// ledger wait readings unmeasured.
	ledgerWaits LedgerWaits
	// auditors and auditConclusions are for audit_conclusions: who the audit
	// is, and the conclusions they stored before an instant.
	auditors         Auditors
	auditConclusions func(who []string, to time.Time) ([]auditConclusionRow, error)
	// actions reads the action records (action_rollback_declared_ratio) and
	// d10 the D10 status, for maturity_level; nil leaves those conditions
	// unmeasured.
	actions actionLister
	d10     D10Read
}

func (s ledgerSource) readings(w Window) ([]Reading, error) {
	var out []Reading
	t := newStepTimer(w)
	defer t.done()
	runs, err := s.latestByKey("pipeline_seen", "uid", w.From)
	if err != nil {
		return nil, fmt.Errorf("pipeline_seen: %w", err)
	}
	out = append(out, ciReadings(runs, w)...)
	t.mark("ciReadings")
	installs, err := s.unitInstallReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, installs...)
	t.mark("unitInstallReadings")
	out = append(out, ciFailureReadings(runs, s.tasks, w)...)
	out = append(out, ciFailedRunReadings(runs, w)...)
	t.mark("ciFailureReadings")
	judged, err := s.ofType("prod_release_judged", w.From, farFuture)
	if err != nil {
		return nil, fmt.Errorf("prod_release_judged: %w", err)
	}
	ctx := s.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	if runsStep(ctx, "wall_blocks") {
		walls := wallBlockReadings(ctx, runs, judged, s.tasks, s.read, w)
		out = append(out, walls...)
		out = append(out, s.lineWallBlockReadings(walls, w)...)
	}
	t.mark("wallBlockReadings")
	out = append(out, prodWaitReadings(judged, w)...)
	t.mark("prodWaitReadings")
	blocked := wallBlocks(runs, judged, s.tasks, w)
	out = append(out, deliveryReading(runs, w))
	t.mark("deliveryReading")
	out = append(out, landReadings(runs, w)...)
	out = append(out, readyReadings(runs, w)...)
	t.mark("landReadings")
	if runsStep(ctx, "line_ci") {
		out = append(out, s.lineCIReadings(ctx, runs, w)...)
	}
	t.mark("lineCIReadings")
	lines, err := s.lineOwnerReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, lines...)
	t.mark("lines")
	daily, err := s.lineOwnerDailyCardReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, daily...)
	t.mark("daily")
	ownerThread, err := s.ownerThreadReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, ownerThread...)
	t.mark("ownerThread")
	reviews, err := s.reviewAgeReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, reviews...)
	t.mark("reviews")
	out = append(out, lineRollbackReading(w))
	t.mark("lineRollbackReading")
	out = lineUnknownShares(out, w)
	t.mark("lineUnknownShares")
	actorShares, err := s.lineActorShares(w)
	if err != nil {
		return nil, err
	}
	out = append(out, actorShares...)
	t.mark("actorShares")
	out = append(out, s.lawLandingReadings(w)...)
	t.mark("lawLandingReadings")
	out = append(out, s.mapCheckReadings(w)...)
	out = append(out, s.mapScoreReadings(w)...)
	t.mark("mapCheckReadings")
	out = append(out, s.serverBypassReadings(w)...)
	t.mark("serverBypassReadings")
	if runsStep(ctx, "lane") {
		laneRuns := runs
		if since := w.To.Add(-laneLookBack); since.Before(w.From) {
			if laneRuns, err = s.latestByKey("pipeline_seen", "uid", since); err != nil {
				return nil, fmt.Errorf("pipeline_seen: %w", err)
			}
		}
		out = append(out, s.laneReadings(ctx, laneRuns, w)...)
	}
	t.mark("laneReadings")
	if runsStep(ctx, "fixes") {
		out = append(out, s.fixReadings(ctx, runs, w)...)
		since := w.From.Add(-reworkLookback)
		reworkRuns, err := s.latestByKey("pipeline_seen", "uid", since)
		if err != nil {
			return nil, fmt.Errorf("pipeline_seen: %w", err)
		}
		deploys, err := s.ofType("release.deploy.finished", since, w.To)
		if err != nil {
			return nil, fmt.Errorf("release.deploy.finished: %w", err)
		}
		out = append(out, s.reworkReadings(ctx, reworkRuns, deploys, w)...)
	}
	t.mark("fixReadings")
	plan, err := s.planReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, plan...)
	t.mark("plan")
	owner, err := s.ownerReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, owner...)
	t.mark("owner")
	blocks, err := s.guardBlockReading(w)
	if err != nil {
		return nil, err
	}
	out = append(out, blocks)
	t.mark("blocks")
	lineBlocks, err := s.lineGuardBlockReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, lineBlocks...)
	t.mark("lineBlocks")
	hints, err := s.guardHintReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, hints...)
	ciAsks, err := s.ciAskReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, ciAsks...)
	adopted, err := s.hintAdoptionReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, adopted...)
	t.mark("hints")
	out = append(out, s.ledgerWaitReadings(w)...)
	t.mark("ledgerWaits")
	out = append(out, s.auditConclusionReadings(w)...)
	t.mark("auditConclusions")
	verify, err := s.ledgerVerifyReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, verify...)
	t.mark("ledgerVerify")
	buffers, err := s.bufferReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, buffers...)
	t.mark("buffers")
	misses, err := s.capMissReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, misses...)
	t.mark("capMisses")
	refused, err := s.refusalReadings(w, blocked)
	if err != nil {
		return nil, err
	}
	out = append(out, refused...)
	t.mark("refused")
	waits, err := s.lawWaitReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, waits...)
	t.mark("waits")
	if runsStep(ctx, "out_of_domain") {
		out = append(out, s.outOfDomainReadings(w)...)
	}
	t.mark("outOfDomainReadings")
	checkups, err := s.checkupCoverageReading(w)
	if err != nil {
		return nil, err
	}
	out = append(out, checkups)
	t.mark("checkups")
	scans, err := s.lawScanReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, scans...)
	t.mark("scans")
	asks, err := s.askWaitReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, asks...)
	t.mark("asks")
	edges, err := s.edgeReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, edges...)
	t.mark("edges")
	ui, err := s.uiStableReadings(w)
	if err != nil {
		return nil, err
	}
	out = append(out, ui...)
	t.mark("ui")
	deploys, err := s.deployReadings(w)
	if err != nil {
		return nil, err
	}
	t.mark("deploys")
	out = append(out, deploys...)
	if runsStep(ctx, "maturity") {
		maturity, err := s.maturityReadings(ctx, out, w)
		if err != nil {
			return nil, err
		}
		out = append(out, maturity...)
	}
	t.mark("maturity")
	return out, nil
}

func str(b map[string]any, k string) string {
	if v, ok := b[k].(string); ok {
		return v
	}
	return ""
}

func instant(b map[string]any, k string) (time.Time, bool) {
	v := str(b, k)
	if v == "" {
		return time.Time{}, false
	}
	t, err := time.Parse(time.RFC3339Nano, v)
	return t, err == nil
}

func in(t time.Time, w Window) bool { return !t.Before(w.From) && t.Before(w.To) }

// median is percentile_cont(0.5): the middle value, or the mean of the two
// middle values.
func median(xs []float64) *float64 {
	if len(xs) == 0 {
		return nil
	}
	s := append([]float64(nil), xs...)
	sort.Float64s(s)
	m := len(s) / 2
	v := s[m]
	if len(s)%2 == 0 {
		v = (s[m-1] + s[m]) / 2
	}
	return &v
}

type runStats struct {
	runs, ok int
	run      []float64
}

// completedRuns groups the runs of a kind that completed in the window by
// pipeline. A run whose times do not parse is left out.
func completedRuns(rows []eventlog.Row, kind string, w Window) map[string]*runStats {
	by := map[string]*runStats{}
	for _, r := range rows {
		b := r.Body
		if str(b, "kind") != kind {
			continue
		}
		started, ok2 := instant(b, "started_at")
		done, ok3 := instant(b, "completed_at")
		if !ok2 || !ok3 || !in(done, w) {
			continue
		}
		p := str(b, "pipeline")
		st := by[p]
		if st == nil {
			st = &runStats{}
			by[p] = st
		}
		st.runs++
		if str(b, "result") == "Succeeded" {
			st.ok++
		}
		st.run = append(st.run, done.Sub(started).Seconds())
	}
	return by
}

// ciReadings: kind=ci runs (ci-*), one set per pipeline. Run time is
// started_at to completed_at. Landing runs (bifrost-land) are not here: the
// ledger records them as another kind, and the CI line ruled on 2026-11-24
// that they stay a class of their own, since most land failures are refusals
// (no CI run, a rebase conflict, the freeze chain), not red tests, and would
// read the CI failure rate high. The queue is read from Prometheus
// (promReadings, ciQueueReadings) and does count land-* pods.
func ciReadings(rows []eventlog.Row, w Window) []Reading {
	src := "event ledger pipeline_seen kind=ci, latest fact per run uid, completed in window"
	by := completedRuns(rows, "ci", w)
	if len(by) == 0 {
		return []Reading{finish(Reading{Name: "ci_run_p50_seconds", Unit: "seconds", Window: w, Definition: def(src, "median of completed_at - started_at")}, true)}
	}
	names := make([]string, 0, len(by))
	for p := range by {
		names = append(names, p)
	}
	sort.Strings(names)
	all := &runStats{}
	for _, p := range names {
		all.runs += by[p].runs
		all.ok += by[p].ok
		all.run = append(all.run, by[p].run...)
	}
	var out []Reading
	for _, p := range append([]string{AllPipelines}, names...) {
		st := by[p]
		if p == AllPipelines {
			st = all
		}
		l := map[string]string{"pipeline": p}
		out = append(out,
			finish(Reading{Name: "ci_run_p50_seconds", Labels: l, Value: median(st.run), Unit: "seconds", Samples: st.runs, Window: w, Definition: def(src, "median of completed_at - started_at")}, true),
			finish(Reading{Name: "ci_success_ratio", Labels: l, Value: ratio(st.ok, st.runs), Unit: "ratio", Samples: st.runs, MinSamples: RatioMinSamples, Window: w, Definition: def(src, "runs with result Succeeded / runs")}, false),
		)
	}
	return out
}

// AllPipelines labels the row that reads every pipeline's runs together
// (pipeline=all, run_prefix=all for the queue): a median over all the runs,
// not a mean of the per-pipeline medians, so a page shows a total without
// summing rows itself (LAW-8). It comes first.
const AllPipelines = "all"

// deliveryReading: kind=delivery runs, all pipelines together.
func deliveryReading(rows []eventlog.Row, w Window) Reading {
	runs, ok := 0, 0
	for _, st := range completedRuns(rows, "delivery", w) {
		runs += st.runs
		ok += st.ok
	}
	src := "event ledger pipeline_seen kind=delivery, latest fact per run uid, completed in window"
	return finish(Reading{Name: "delivery_success_ratio", Value: ratio(ok, runs), Unit: "ratio", Samples: runs, MinSamples: RatioMinSamples, Window: w, Definition: def(src, "runs with result Succeeded / runs")}, false)
}

// ownerReadings: what the Owner did that the system recorded. Answers he
// gives in a thread are not recorded by the platform and are not counted
// (the question tool has had no new question since 2026-11-12; the
// communication line checked, 2026-11-20).
//
// Only cards the Owner decided himself count (decided_by "owner"): expired
// cards, cards a rule ran and cards their requester withdrew are not his
// actions. decided_by is recorded from decidedBySince; a window that starts
// earlier cannot tell them apart and the two approval readings are unmeasured.
func (s ledgerSource) ownerReadings(w Window) ([]Reading, error) {
	// approval_seen and question_seen are re-recorded on each pass; a fact
	// decided in the window may have been first seen long before it.
	approvals, err := s.latestByKey("approval_seen", "approval", time.Time{})
	if err != nil {
		return nil, fmt.Errorf("approval_seen: %w", err)
	}
	var waits []float64
	for _, r := range approvals {
		created, ok1 := instant(r.Body, "created_at")
		decided, ok2 := instant(r.Body, "decided_at")
		if ok1 && ok2 && in(decided, w) && str(r.Body, "decided_by") == "owner" {
			waits = append(waits, decided.Sub(created).Seconds())
		}
	}
	early := w.From.Before(decidedBySince)
	questions, err := s.latestByKey("question_seen", "question", time.Time{})
	if err != nil {
		return nil, fmt.Errorf("question_seen: %w", err)
	}
	answered := 0
	for _, r := range questions {
		if t, ok := instant(r.Body, "answered_at"); ok && in(t, w) {
			answered++
		}
	}
	decided := len(waits)
	ad := def("event ledger approval_seen and question_seen, latest fact per approval / question", "approvals the Owner decided (decided_by owner) in window + questions answered in window")
	ad.Version = OwnerDefinitionVersion
	wd := def("event ledger approval_seen, latest fact per approval", "median of decided_at - created_at over approvals the Owner decided (decided_by owner) in window")
	wd.Version = OwnerDefinitionVersion
	interruptions, err := s.interruptionReading(w)
	if err != nil {
		return nil, err
	}
	privilege, err := s.privilegeReading(w)
	if err != nil {
		return nil, err
	}
	if early {
		note := "decided_by is recorded from " + decidedBySince.Format(time.RFC3339) + "; this window starts earlier"
		return []Reading{
			finish(Reading{Name: "owner_actions", Unit: "count", Window: w, Definition: ad, Note: note}, false),
			interruptions,
			privilege,
			finish(Reading{Name: "owner_wait_p50_seconds", Unit: "seconds", Window: w, Definition: wd, Note: note}, true),
		}, nil
	}
	actions := finish(Reading{Name: "owner_actions", Value: count(decided + answered), Unit: "count", Samples: decided + answered, Window: w,
		Note:       "excludes answers given in threads, which the platform does not record",
		Labels:     map[string]string{"approvals_decided": fmt.Sprint(decided), "questions_answered": fmt.Sprint(answered)},
		Definition: ad}, false)
	measuredZero(&actions)
	return []Reading{
		actions,
		interruptions,
		privilege,
		finish(Reading{Name: "owner_wait_p50_seconds", Value: median(waits), Unit: "seconds", Samples: decided, Window: w, Definition: wd}, true),
	}, nil
}

// OwnerDefinitionVersion is owner_actions' and owner_wait_p50_seconds' own
// version. 2 (TD-609): only cards decided_by "owner" count; 1 counted every
// decided card, expired and rule-run ones too.
const OwnerDefinitionVersion = "2"

// decidedBySince is the first approval_seen fact carrying decided_by: the card
// decided 2026-11-25 19:18:46Z.
var decidedBySince = time.Date(2026, 11, 25, 19, 18, 46, 0, time.UTC)

// InterruptionsDefinitionVersion is owner_interruptions' own version. 2
// (2026-11-23): the label "failed" read as "the push did not arrive" to the
// coordinator; it counts pushes saying an approved card failed to run, so it
// is now card_failed, and by_kind splits the counted pushes (created,
// reminder_waiting, unknown, ...).
const InterruptionsDefinitionVersion = "2"

// notifiedSince is when the ledger began keeping the pushes to the Owner's
// phone: the first PROD release with approval.card.notified (2026-11-20
// 16:20:43Z, bifrost-deliver-platform-prod-1795191637, 7c4db486). A window
// that starts earlier would count only part of it.
var notifiedSince = time.Date(2026, 11, 20, 16, 20, 43, 0, time.UTC)

// interruptionReading: owner_interruptions, the pushes about a card that
// reached the Owner's phone in the window (approval.card.notified, any kind
// but failed). Origin: the metrics line, 2026-11-20 ("relax cards into
// records", LAW-6): how often he is interrupted had no system record across
// the change; the comm line put the pushes on the ledger.
func (s ledgerSource) interruptionReading(w Window) (Reading, error) {
	const name = "owner_interruptions"
	d := def("event ledger approval.card.notified (one per push about a card: created, reminder, result)",
		"pushes in the window whose kind is not failed; labels: card_failed = pushes saying an approved card failed to run, by_kind = the counted pushes by kind")
	d.Version = InterruptionsDefinitionVersion
	if w.From.Before(notifiedSince) {
		return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "the ledger keeps the pushes only since " + notifiedSince.Format(time.RFC3339) + "; this window starts earlier"}, false), nil
	}
	rows, err := s.ofType("approval.card.notified", w.From, w.To)
	if err != nil {
		return Reading{}, fmt.Errorf("approval.card.notified: %w", err)
	}
	sent, failed := 0, 0
	kinds := map[string]int{}
	for _, r := range rows {
		k := str(r.Body, "kind")
		if k == "failed" {
			failed++
			continue
		}
		sent++
		kinds[k]++
	}
	labels := map[string]string{"card_failed": fmt.Sprint(failed)}
	if len(kinds) > 0 {
		names := make([]string, 0, len(kinds))
		for k := range kinds {
			names = append(names, k)
		}
		sort.Strings(names)
		parts := make([]string, 0, len(names))
		for _, k := range names {
			parts = append(parts, fmt.Sprintf("%s %d", k, kinds[k]))
		}
		labels["by_kind"] = strings.Join(parts, ", ")
	}
	r := finish(Reading{Name: name, Value: count(sent), Unit: "count", Samples: sent, Window: w, Definition: d,
		Labels: labels}, false)
	measuredZero(&r)
	return r, nil
}

// privilegeSince is when the ledger began keeping the Owner's privilege uses
// (owner.privilege.used): the PROD release of its producer (bus/privilege),
// as the communication line reported it. Windows that start earlier are
// unmeasured, never a zero nobody counted. Zero would mean no producer.
var privilegeSince = time.Date(2026, 11, 21, 21, 6, 32, 0, time.UTC)

// privilegeReading: owner_privilege_uses, the times in the window the Owner
// stepped in to move something that was stuck (lines waiting on each other, or
// nothing saying whose it is). Origin: LAW-6:
// the privilege must exist, its uses should fall, and the count is the fixed
// reference for every before-and-after. The facts are the coordinator's, the
// definition Audit's; this only counts what the ledger holds.
//
// lands: LAW-6.6 kind: measure
func (s ledgerSource) privilegeReading(w Window) (Reading, error) {
	const name = "owner_privilege_uses"
	d := def("event ledger owner.privilege.used (one per time the Owner stepped in)",
		"events in the window; unmeasured while no use has ever been recorded")
	d.Version = "2"
	if privilegeSince.IsZero() {
		return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "no producer of owner.privilege.used yet; the uses are only in a hand-kept note, which is not a system record (LAW-8)"}, false), nil
	}
	if w.From.Before(privilegeSince) {
		return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "the ledger keeps privilege uses only since " + privilegeSince.Format(time.RFC3339) + "; this window starts earlier"}, false), nil
	}
	rows, err := s.ofType("owner.privilege.used", w.From, w.To)
	if err != nil {
		return Reading{}, fmt.Errorf("owner.privilege.used: %w", err)
	}
	if len(rows) == 0 {
		// The producer records a use only when someone calls record_privilege_use; with no use
		// ever recorded, a 0 cannot be told from uses nobody recorded.
		ever, err := s.ofType("owner.privilege.used", privilegeSince, w.To)
		if err != nil {
			return Reading{}, fmt.Errorf("owner.privilege.used: %w", err)
		}
		if len(ever) == 0 {
			return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
				Note: "no privilege use has ever been recorded; uses are recorded by hand (record_privilege_use), so a 0 here cannot be told from uses not recorded"}, false), nil
		}
	}
	r := finish(Reading{Name: name, Value: count(len(rows)), Unit: "count", Samples: len(rows), Window: w, Definition: d}, false)
	measuredZero(&r)
	return r, nil
}

// mainLookback is how far before the window a commit's arrival on main is
// looked for; a commit older than that is not timed.
const mainLookback = 30 * 24 * time.Hour

// deployReadings: successful deploys per environment (prod_deploys,
// stg_deploys), and for each deployed commit the time from reaching main to
// its first deploy there (main_to_prod_p50_seconds, main_to_stg_p50_seconds).
// Only the commit a deploy names is timed (the commits it carries along are
// not traced through git ancestry in version 1).
func (s ledgerSource) deployReadings(w Window) ([]Reading, error) {
	rows, err := s.ofType("release.deploy.finished", w.From, w.To)
	if err != nil {
		return nil, fmt.Errorf("release.deploy.finished: %w", err)
	}
	mains, err := s.ofType("git.main.advanced", w.From.Add(-mainLookback), w.To)
	if err != nil {
		return nil, fmt.Errorf("git.main.advanced: %w", err)
	}
	// A commit already deployed before the window had its first deploy then: a
	// redeploy in the window is not its lead time (TD-609).
	earlier, err := s.ofType("release.deploy.finished", w.From.Add(-mainLookback), w.From)
	if err != nil {
		return nil, fmt.Errorf("release.deploy.finished before the window: %w", err)
	}
	var out []Reading
	for _, env := range []string{"prod", "stg"} {
		out = append(out, envDeployReadings(env, rows, earlier, mains, w)...)
		out = append(out, repoDeployReadings(env, earlier, rows, w)...)
	}
	return append(out, mainAdvanceReadings(mains, w)...), nil
}

// envDeployReadings is deployReadings for one environment: <env>_deploys and
// main_to_<env>_p50_seconds.
func envDeployReadings(env string, rows, earlier, mains []eventlog.Row, w Window) []Reading {
	type key struct{ repo, sha string }
	firstDeploy := map[key]time.Time{}
	byRepo := map[string]int{}
	total := 0
	for _, r := range rows {
		b := r.Body
		if str(b, "env") != env || str(b, "change") != "succeeded" {
			continue
		}
		total++
		byRepo[str(b, "repo")]++
		k := key{str(b, "repo"), str(b, "sha")}
		if t, ok := firstDeploy[k]; !ok || r.At.Before(t) {
			firstDeploy[k] = r.At
		}
	}
	src := "event ledger release.deploy.finished env=" + env + " change=succeeded"
	labels := map[string]string{}
	for repo, n := range byRepo {
		labels[repo] = fmt.Sprint(n)
	}
	deploys := finish(Reading{Name: env + "_deploys", Value: count(total), Unit: "count", Samples: total, Labels: labels, Window: w,
		Definition: def(src, "successful "+env+" deploys finished in window; labels give the count per repository")}, false)
	measuredZero(&deploys)

	for _, r := range earlier {
		if str(r.Body, "env") == env && str(r.Body, "change") == "succeeded" && r.At.Before(w.From) {
			delete(firstDeploy, key{str(r.Body, "repo"), str(r.Body, "sha")})
		}
	}
	reached := map[key]time.Time{}
	for _, r := range mains {
		k := key{str(r.Body, "repo"), str(r.Body, "commit")}
		if t, ok := reached[k]; !ok || r.At.Before(t) {
			reached[k] = r.At
		}
	}
	var leads []float64
	notOnMain := 0
	for k, d := range firstDeploy {
		if m, ok := reached[k]; ok && !d.Before(m) {
			leads = append(leads, d.Sub(m).Seconds())
		} else {
			notOnMain++
		}
	}
	note := "version 1 times only the commit a deploy names; the commits it carries along are not traced"
	if notOnMain > 0 {
		note += fmt.Sprintf("; %d deployed commits were not seen reaching main in the 30 days before and are left out", notOnMain)
	}
	lead := finish(Reading{Name: "main_to_" + env + "_p50_seconds", Value: median(leads), Unit: "seconds", Samples: len(leads), Window: w,
		Definition: def("event ledger git.main.advanced and "+src, "median of (first "+env+" deploy of a commit) - (commit reached main), deployed commits only, main looked up 30 days back"),
		Note:       note}, true)
	return []Reading{deploys, lead}
}

// repoDeployReadings: <env>_deploys_by_repo, a row per repository, the
// successful deploys in the window that brought that repository a commit the
// lane's deploy before in the env did not run (the repos field: repo@sha). A
// repository carried at the same commit is not counted: a platform deploy
// always carries bifrost-ui (3-4, ask m_01M9K759CVYBJRSX9Z4M8NF944). Compared
// within the lane, as two lanes may carry one repository at different commits.
// Deploys recorded before repos was (event 473519, 2026-12-11) say nothing of
// what they carried: while the window holds one, or a repository's deploy
// before is one, no row has a value.
func repoDeployReadings(env string, earlier, rows []eventlog.Row, w Window) []Reading {
	name := env + "_deploys_by_repo"
	d := def("event ledger release.deploy.finished env="+env+" change=succeeded, its repos (repo@sha)",
		"per repository, deploys finished in window whose repos give it a commit other than the one the same lane's deploy before in "+env+" gave (that deploy looked up 30 days back); a repository first seen in a lane counts")
	all := append(append([]eventlog.Row{}, earlier...), rows...)
	sort.SliceStable(all, func(i, j int) bool { return all[i].At.Before(all[j].At) })
	type key struct{ lane, repo string }
	last := map[key]string{}
	blind := map[string]bool{} // lanes whose deploy before named no repos
	counts := map[string]int{}
	unknown, bare := 0, 0
	for _, r := range all {
		b := r.Body
		if str(b, "env") != env || str(b, "change") != "succeeded" {
			continue
		}
		lane := str(b, "lane")
		list, _ := b["repos"].([]any)
		inWin := in(r.At, w)
		if len(list) == 0 {
			blind[lane] = true
			if inWin {
				bare++
			}
			continue
		}
		for _, x := range list {
			repo, sha, ok := strings.Cut(fmt.Sprint(x), "@")
			if !ok || repo == "" {
				continue
			}
			k := key{lane, repo}
			prev, seen := last[k]
			if inWin {
				switch {
				case !seen && blind[lane]:
					unknown++
				case prev != sha:
					counts[repo]++
				}
			}
			last[k] = sha
		}
		blind[lane] = false
	}
	if bare > 0 || unknown > 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: fmt.Sprintf("%d deploys in the window name no repos and %d repositories follow one that named none: no value until a window holds only deploys that name them", bare, unknown)}, false)
		r.Status = StatusTooFew
		return []Reading{r}
	}
	if len(counts) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d}, false)
		measuredZero(&r)
		return []Reading{r}
	}
	repos := make([]string, 0, len(counts))
	for repo := range counts {
		repos = append(repos, repo)
	}
	sort.Strings(repos)
	out := make([]Reading, 0, len(repos))
	for _, repo := range repos {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"repo": repo}, Value: count(counts[repo]), Unit: "count",
			Samples: counts[repo], Window: w, Definition: d}, false))
	}
	return out
}

// mainAdvanceReadings: how often main moved in the window, a row per
// repository and an all row first (LAW-8: a page does not sum rows). The hook
// appends one git.main.advanced per move of main, not per commit: a landing
// lands one ready branch, usually one commit, so this counts landings into
// main, and the commits one push carries along are not counted apart. A repo
// with no move in the window has no row (the watched list is not known here);
// the all row is a measured zero.
func mainAdvanceReadings(mains []eventlog.Row, w Window) []Reading {
	type key struct{ repo, commit string }
	seen := map[key]bool{}
	byRepo := map[string]int{}
	total := 0
	for _, r := range mains {
		k := key{str(r.Body, "repo"), str(r.Body, "commit")}
		if !in(r.At, w) || k.repo == "" || seen[k] {
			continue
		}
		seen[k] = true
		byRepo[k.repo]++
		total++
	}
	src := "event ledger git.main.advanced"
	rule := "moves of main in window (one per push to main, a commit counted once), per repository and over all (repo=all)"
	all := finish(Reading{Name: "main_advances", Value: count(total), Unit: "count", Samples: total,
		Labels: map[string]string{"repo": AllPipelines}, Window: w, Definition: def(src, rule)}, false)
	measuredZero(&all)
	out := []Reading{all}
	repos := make([]string, 0, len(byRepo))
	for repo := range byRepo {
		repos = append(repos, repo)
	}
	sort.Strings(repos)
	for _, repo := range repos {
		n := byRepo[repo]
		out = append(out, finish(Reading{Name: "main_advances", Value: count(n), Unit: "count", Samples: n,
			Labels: map[string]string{"repo": repo}, Window: w, Definition: def(src, rule)}, false))
	}
	return out
}
