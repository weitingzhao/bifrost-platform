package evalreadings

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// median must equal Postgres percentile_cont(0.5), which the first live check
// (2026-11-20, against the PROD ledger) used: the mean of the two middle values.
func TestMedianIsPercentileCont(t *testing.T) {
	if v := median([]float64{3, 1, 2}); *v != 2 {
		t.Fatalf("odd: %v", *v)
	}
	if v := median([]float64{4, 1, 3, 2}); *v != 2.5 {
		t.Fatalf("even: %v", *v)
	}
	if median(nil) != nil {
		t.Fatal("empty must be nil")
	}
}

func row(typ string, at time.Time, body map[string]any) eventlog.Row {
	return eventlog.Row{Type: typ, At: at, Body: body}
}

func ts(t time.Time) string { return t.UTC().Format(time.RFC3339) }

// The readings from rows the ledger would give: runs inside and outside the
// window, an approval decided before the window, a deploy whose commit never
// reached main in the lookback, a stg deploy.
func TestLedgerReadingsFromRows(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 7)
	mid := w.From.Add(48 * time.Hour)
	// The fixture's window predates decided_by; stand its start inside the recorded span
	// (TestOwnerReadingsBeforeDecidedBy covers a window that starts earlier).
	defer func(v time.Time) { decidedBySince = v }(decidedBySince)
	decidedBySince = w.From
	var pipes []eventlog.Row
	for i := 0; i < 12; i++ {
		start := mid.Add(time.Duration(i) * time.Minute)
		result := "Succeeded"
		if i == 0 {
			result = "Failed"
		}
		pipes = append(pipes, row("pipeline_seen", start, map[string]any{"uid": i, "kind": "ci", "pipeline": "bifrost-ci-platform", "result": result,
			"created_at": ts(start.Add(-10 * time.Second)), "started_at": ts(start), "completed_at": ts(start.Add(time.Duration(100+i) * time.Second))}))
	}
	// Completed after the window closed: not counted.
	late := w.To.Add(time.Hour)
	pipes = append(pipes, row("pipeline_seen", late, map[string]any{"kind": "ci", "pipeline": "bifrost-ci-platform", "result": "Failed",
		"created_at": ts(late), "started_at": ts(late), "completed_at": ts(late.Add(time.Minute))}))
	pipes = append(pipes, row("pipeline_seen", mid, map[string]any{"kind": "delivery", "pipeline": "bifrost-deliver-platform", "result": "Succeeded",
		"created_at": ts(mid), "started_at": ts(mid), "completed_at": ts(mid.Add(time.Minute))}))

	approvals := []eventlog.Row{
		row("approval_seen", mid, map[string]any{"approval": 1, "created_at": ts(mid), "decided_at": ts(mid.Add(60 * time.Second)), "decided_by": "owner"}),
		row("approval_seen", mid, map[string]any{"approval": 2, "created_at": ts(mid), "decided_at": ts(mid.Add(120 * time.Second)), "decided_by": "owner"}),
		row("approval_seen", mid, map[string]any{"approval": 3, "created_at": ts(w.From.Add(-time.Hour)), "decided_at": ts(w.From.Add(-time.Minute)), "decided_by": "owner"}),
		// TD-609: expired by the platform and withdrawn by its requester in the window: not the Owner's actions.
		row("approval_seen", mid, map[string]any{"approval": 5, "created_at": ts(mid), "decided_at": ts(mid.Add(time.Hour)), "decided_by": "platform"}),
		row("approval_seen", mid, map[string]any{"approval": 6, "created_at": ts(mid), "decided_at": ts(mid.Add(time.Hour)), "decided_by": "local_x"}),
		row("approval_seen", mid, map[string]any{"approval": 4, "created_at": ts(mid)}), // still pending
	}
	questions := []eventlog.Row{row("question_seen", mid, map[string]any{"question": "q1", "answered_at": ts(mid)})}
	deploys := []eventlog.Row{
		row("release.deploy.finished", mid.Add(10*time.Minute), map[string]any{"env": "prod", "change": "succeeded", "repo": "bifrost-platform", "sha": "aaa"}),
		row("release.deploy.finished", mid.Add(20*time.Minute), map[string]any{"env": "prod", "change": "succeeded", "repo": "bifrost-platform", "sha": "aaa"}),
		row("release.deploy.finished", mid.Add(30*time.Minute), map[string]any{"env": "prod", "change": "succeeded", "repo": "bifrost-platform", "sha": "zzz"}),
		row("release.deploy.finished", mid, map[string]any{"env": "stg", "change": "succeeded", "repo": "bifrost-platform", "sha": "aaa"}),
		row("release.deploy.finished", mid, map[string]any{"env": "prod", "change": "failed", "repo": "bifrost-platform", "sha": "bbb"}),
	}
	mains := []eventlog.Row{row("git.main.advanced", mid, map[string]any{"repo": "bifrost-platform", "commit": "aaa"})}

	src := ledgerSource{
		latestByKey: func(typ, _ string, _ time.Time) ([]eventlog.Row, error) {
			return map[string][]eventlog.Row{"pipeline_seen": pipes, "approval_seen": approvals, "question_seen": questions}[typ], nil
		},
		ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			return map[string][]eventlog.Row{"release.deploy.finished": deploys, "git.main.advanced": mains}[typ], nil
		},
	}
	rs, err := src.readings(w)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]Reading{}
	for _, r := range rs {
		got[r.Name] = r
	}
	check := func(name string, want float64, samples int) {
		t.Helper()
		r, ok := got[name]
		if !ok || r.Value == nil || *r.Value != want || r.Samples != samples || r.Status != StatusOK {
			t.Errorf("%s = %+v, want %v over %d", name, r, want, samples)
		}
	}
	check("ci_run_p50_seconds", 105.5, 12) // 100..111, median of 12 values
	check("ci_success_ratio", 0.917, 12)   // 11/12 rounded to 3 places
	// One delivery run is under RatioMinSamples: too_few, not 1 (TD-609).
	if r := got["delivery_success_ratio"]; r.Status != StatusTooFew || r.Value != nil || r.Samples != 1 {
		t.Errorf("delivery ratio from one run must be too_few: %+v", r)
	}
	check("owner_actions", 3, 3) // approvals 1, 2 and question q1; 3 is before the window, 4 pending
	if r := got["owner_wait_p50_seconds"]; r.Status != StatusTooFew || r.Samples != 2 {
		t.Errorf("owner wait with 2 samples must be too_few: %+v", r)
	}
	check("prod_deploys", 3, 3) // the stg and the failed one are not counted
	if r := got["main_to_prod_p50_seconds"]; r.Status != StatusTooFew || r.Samples != 1 {
		// aaa paired at its first prod deploy (10 minutes); zzz never reached main in the lookback.
		t.Errorf("main to prod: %+v", r)
	}
	if got["prod_deploys"].Labels["bifrost-platform"] != "3" {
		t.Errorf("per-repo label: %+v", got["prod_deploys"].Labels)
	}
	// I39: the stg deploy the prod reading leaves out is stg's own.
	check("stg_deploys", 1, 1)
	if r, ok := got["main_to_stg_p50_seconds"]; !ok || r.Status != StatusTooFew {
		t.Errorf("main to stg: %+v", r)
	}
}

// 2026-11-20, the metrics line: how often the Owner's phone was pushed about a
// card had no system record across "relax cards into records" (LAW-6); the
// comm line put each push on the ledger as approval.card.notified from the
// PROD release of 16:20:43Z. Shape from PROD: kind created, one kind failed
// (#662, 17:22:42Z). 2026-11-23: "failed" was read as an undelivered push, so
// the label is card_failed and by_kind splits the rest. A window starting before the ledger kept them is
// unmeasured; a later window with no push is a measured 0.
func TestOwnerInterruptions(t *testing.T) {
	src := func(rows []eventlog.Row) ledgerSource {
		return ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ != "approval.card.notified" {
				t.Fatalf("read %s", typ)
			}
			return rows, nil
		}}
	}
	day := ClosedWindow(time.Date(2026, 11, 22, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(time.Hour)
	rows := []eventlog.Row{
		row("approval.card.notified", at, map[string]any{"kind": "created", "channel": "ntfy"}),
		row("approval.card.notified", at, map[string]any{"kind": "failed", "channel": "ntfy"}),
		row("approval.card.notified", at, map[string]any{"kind": "created", "channel": "ntfy"}),
		row("approval.card.notified", at, map[string]any{"kind": "reminder_waiting", "channel": "ntfy"}),
	}
	r, err := src(rows).interruptionReading(day)
	if err != nil || r.Status != StatusOK || *r.Value != 3 || r.Labels["card_failed"] != "1" || r.Labels["by_kind"] != "created 2, reminder_waiting 1" || r.Definition.Version != "2" {
		t.Fatalf("three pushes and one failure: %+v %v", r, err)
	}
	r, _ = src(nil).interruptionReading(day)
	if r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("no push is a measured 0: %+v", r)
	}
	r, _ = src(rows).interruptionReading(ClosedWindow(time.Date(2026, 11, 21, 12, 0, 0, 0, time.UTC), 1))
	if r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("11-20 starts before the ledger kept pushes: %+v", r)
	}
}

// LAW-6: privilege uses
// are the fixed before-and-after reference. Until something writes
// owner.privilege.used to the ledger every window is unmeasured, not 0: a
// zero nobody counted would read as "he never had to step in". Once the start
// is set, a window after it counts the events and an empty one is a measured 0.
func TestOwnerPrivilegeUses(t *testing.T) {
	day := ClosedWindow(time.Date(2026, 11, 23, 12, 0, 0, 0, time.UTC), 1)
	at := day.From.Add(2 * time.Hour)
	src := func(rows []eventlog.Row) ledgerSource {
		return ledgerSource{ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
			if typ != "owner.privilege.used" {
				t.Fatalf("read %s", typ)
			}
			return rows, nil
		}}
	}
	used := []eventlog.Row{row("owner.privilege.used", at, map[string]any{"what": "storekit owner"})}
	defer func(v time.Time) { privilegeSince = v }(privilegeSince)

	privilegeSince = time.Time{}
	if r, _ := src(used).privilegeReading(day); r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("no producer yet must be unmeasured: %+v", r)
	}
	privilegeSince = day.From.Add(-24 * time.Hour)
	if r, _ := src(used).privilegeReading(day); r.Status != StatusOK || *r.Value != 1 {
		t.Fatalf("one use: %+v", r)
	}
	if r, _ := src(nil).privilegeReading(day); r.Status != StatusUnmeasured || r.Value != nil {
		t.Fatalf("with no use ever recorded, an empty window is unmeasured: %+v", r)
	}
	// 2026-12-04, Audit: the reading said a measured 0 while the ledger had never held one use; the
	// uses are recorded by hand, so that 0 could not be told from uses not recorded. Once any use is
	// recorded, a window without one is a measured 0.
	earlier := []eventlog.Row{row("owner.privilege.used", day.From.Add(-time.Hour), map[string]any{"what": "x"})}
	inWindow := ledgerSource{ofType: func(_ string, from, _ time.Time) ([]eventlog.Row, error) {
		if !from.Before(day.From) {
			return nil, nil
		}
		return earlier, nil
	}}
	if r, _ := inWindow.privilegeReading(day); r.Status != StatusOK || *r.Value != 0 {
		t.Fatalf("an empty window after a recorded use is a measured 0: %+v", r)
	}
	privilegeSince = day.From.Add(time.Hour)
	if r, _ := src(used).privilegeReading(day); r.Status != StatusUnmeasured {
		t.Fatalf("a window starting before the start: %+v", r)
	}
}

// Origin: TD-609. decided_by is recorded from decidedBySince; a window that starts earlier cannot tell the Owner's
// decisions from expired or withdrawn cards, so both approval readings are unmeasured rather than counting them all.
func TestOwnerReadingsBeforeDecidedBy(t *testing.T) {
	w := ClosedWindow(decidedBySince.Add(24*time.Hour), 7)
	src := ledgerSource{
		latestByKey: func(typ, _ string, _ time.Time) ([]eventlog.Row, error) {
			if typ != "approval_seen" {
				return nil, nil
			}
			mid := w.From.Add(time.Hour)
			return []eventlog.Row{row("approval_seen", mid, map[string]any{"approval": 1, "created_at": ts(mid), "decided_at": ts(mid.Add(time.Minute))})}, nil
		},
		ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return nil, nil },
	}
	rs, err := src.ownerReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	for _, r := range rs {
		if (r.Name == "owner_actions" || r.Name == "owner_wait_p50_seconds") && (r.Status != StatusUnmeasured || r.Value != nil || r.Definition.Version != OwnerDefinitionVersion) {
			t.Fatalf("%s: %+v", r.Name, r)
		}
	}
}

// Origin: TD-609. main_to_prod took a commit's first deploy inside the window, so redeploying a commit first shipped
// weeks earlier read as a lead time of weeks. A commit deployed before the window is left out; a deployed commit
// whose main arrival was not seen is left out and counted in the note.
func TestMainToProdUsesFirstDeployEver(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC), 7)
	mid := w.From.Add(48 * time.Hour)
	before := w.From.Add(-5 * 24 * time.Hour)
	ok := func(at time.Time, sha string) eventlog.Row {
		return row("release.deploy.finished", at, map[string]any{"env": "prod", "change": "succeeded", "repo": "r", "sha": sha})
	}
	src := ledgerSource{ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
		all := map[string][]eventlog.Row{
			"release.deploy.finished": {ok(before, "old"), ok(mid, "old"), ok(mid, "new"), ok(mid, "lost")},
			"git.main.advanced": {
				row("git.main.advanced", before.Add(-time.Hour), map[string]any{"repo": "r", "commit": "old"}),
				row("git.main.advanced", mid.Add(-time.Hour), map[string]any{"repo": "r", "commit": "new"}),
			},
		}[typ]
		var out []eventlog.Row
		for _, r := range all {
			if !r.At.Before(from) && r.At.Before(to) {
				out = append(out, r)
			}
		}
		return out, nil
	}}
	rs, err := src.deployReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	lead := rs[1]
	if lead.Samples != 1 || !strings.Contains(lead.Note, "1 deployed commits were not seen reaching main") {
		t.Fatalf("lead: %+v", lead)
	}
}

// 2026-12-05, the Design line: the brief's CI blocks had no total and a page
// may not sum rows itself (LAW-8). pipeline=all is the median over every run
// and the success over every run, not a mean of the per-pipeline rows: five
// platform runs of 10 s and one of 20 s and six infra runs of 100 s give 60 s,
// where a mean of the two medians would give 55 s.
func TestCIReadingsAllPipelinesRow(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	mid := w.From.Add(time.Hour)
	var rows []eventlog.Row
	run := func(pipeline, result string, secs int) {
		rows = append(rows, row("pipeline_seen", mid, map[string]any{"uid": len(rows), "kind": "ci", "pipeline": pipeline, "result": result,
			"started_at": ts(mid), "completed_at": ts(mid.Add(time.Duration(secs) * time.Second))}))
	}
	for i := 0; i < 5; i++ {
		run("bifrost-ci-platform", "Succeeded", 10)
	}
	run("bifrost-ci-platform", "Failed", 20)
	for i := 0; i < 6; i++ {
		run("bifrost-ci-infra", "Succeeded", 100)
	}
	rs := ciReadings(rows, w)
	if len(rs) != 6 || rs[0].Labels["pipeline"] != AllPipelines || rs[1].Labels["pipeline"] != AllPipelines {
		t.Fatalf("the all rows come first, then one pair per pipeline: %+v", rs)
	}
	if r := rs[0]; r.Name != "ci_run_p50_seconds" || r.Value == nil || *r.Value != 60 || r.Samples != 12 {
		t.Fatalf("all run time: %+v", r)
	}
	if r := rs[1]; r.Name != "ci_success_ratio" || r.Value == nil || *r.Value != 0.917 || r.Samples != 12 {
		t.Fatalf("all success: %+v", r)
	}
}

// 2026-12-05, the UI line (3-4-verify-release-ci/I25): the CI page's merge flow
// needs how often each repository's main moved a day. One push seen twice
// counts once; a move before the window does not count; the all row comes first.
func TestMainAdvancesPerRepo(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 5, 12, 0, 0, 0, time.UTC), 1)
	mid := w.From.Add(time.Hour)
	adv := func(at time.Time, repo, commit string) eventlog.Row {
		return row("git.main.advanced", at, map[string]any{"repo": repo, "commit": commit})
	}
	rs := mainAdvanceReadings([]eventlog.Row{
		adv(mid, "bifrost-platform", "a"), adv(mid, "bifrost-platform", "a"), adv(mid, "bifrost-platform", "b"),
		adv(mid, "bifrost-trade-infra", "c"), adv(w.From.Add(-time.Hour), "bifrost-trade-infra", "old"),
	}, w)
	want := []struct {
		repo string
		n    float64
	}{{AllPipelines, 3}, {"bifrost-platform", 2}, {"bifrost-trade-infra", 1}}
	if len(rs) != len(want) {
		t.Fatalf("rows: %+v", rs)
	}
	for i, x := range want {
		if rs[i].Labels["repo"] != x.repo || rs[i].Value == nil || *rs[i].Value != x.n || rs[i].Status != StatusOK {
			t.Errorf("row %d = %+v, want %s %v", i, rs[i], x.repo, x.n)
		}
	}
	// Nothing moved: the all row is a measured zero, not unmeasured.
	if z := mainAdvanceReadings(nil, w); len(z) != 1 || z[0].Value == nil || *z[0].Value != 0 || z[0].Status != StatusOK {
		t.Errorf("empty: %+v", z)
	}
}
