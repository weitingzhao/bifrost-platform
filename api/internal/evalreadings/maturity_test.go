// Origin: 2026-12-08, LAW-13 v4 (approval #929): the metrics line serves maturity_level for the audit line's ruler.
package evalreadings

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actionrecord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// allMet is a system whose every condition through M4 is met.
func allMet() maturitySystem {
	return maturitySystem{CI: matMet, STG: matMet, Rollback: matMet, PostRelease: matMet, VerifyOverdue14d: matMet,
		FixesPerRelease: matMet, Graduation: matMet, Business: matMet, D10: matMet}
}

func m2Only() maturitySystem {
	return maturitySystem{CI: matMet, STG: matMet, Rollback: matMet, PostRelease: matMet, VerifyOverdue14d: matUnmeasured,
		FixesPerRelease: matUnmeasured, Graduation: matUnmeasured, Business: matUnmeasured, D10: matUnmeasured}
}

func lineAt(rs []Reading, line string) Reading {
	for _, r := range rs {
		if r.Labels["line"] == line && line != "" || line == "" && r.Labels["scope"] == "tree" {
			return r
		}
	}
	return Reading{}
}

func levelOf(t *testing.T, r Reading) int {
	t.Helper()
	if r.Status != StatusOK || r.Value == nil {
		t.Fatalf("%+v", r)
	}
	return int(*r.Value)
}

func TestMaturityUnmeasuredCountsAsNotMet(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	sys := m2Only()
	sys.CI = matUnmeasured
	rs := maturityRows(sys, []maturityLine{{Line: "a", Delivered: matMet, M2Held14d: matUnmeasured}}, w)
	a := lineAt(rs, "a")
	if got := levelOf(t, a); got != 1 {
		t.Fatalf("level %d, want 1: %s", got, a.Note)
	}
	if a.Labels["m2_ci"] != "unmeasured" || a.Labels["m1_delivered"] != "met" || a.Labels["m2_scope"] != "system" {
		t.Fatalf("labels %v", a.Labels)
	}
	if a.Note == "" || a.Unit != "level" || a.Definition.Version != MaturityDefinitionVersion {
		t.Fatalf("%+v", a)
	}
}

// Positive control: the same line with every M2 condition met reads 2.
func TestMaturityDeliveredAndM2MetIsTwo(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	rs := maturityRows(m2Only(), []maturityLine{{Line: "a", Delivered: matMet, M2Held14d: matNotMet}}, w)
	if got := levelOf(t, lineAt(rs, "a")); got != 2 {
		t.Fatalf("level %d, want 2", got)
	}
	if got := levelOf(t, lineAt(rs, "")); got != 2 {
		t.Fatalf("tree %d, want 2", got)
	}
}

// The rollback rows are not pooled: the lowest tier decides.
func TestMaturityRollbackLowestTier(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	v := func(x float64) *float64 { return &x }
	rows := []Reading{
		{Name: "ci_success_ratio", Labels: map[string]string{"pipeline": AllPipelines}, Value: v(0.9), Status: StatusOK},
		{Name: "main_to_prod_p50_seconds", Value: v(600), Status: StatusOK},
		{Name: "post_release_rework", Value: v(0), Status: StatusOK},
		{Name: "action_rollback_declared_ratio", Labels: map[string]string{"law": "signed"}, Value: v(1), Status: StatusOK},
		{Name: "action_rollback_declared_ratio", Labels: map[string]string{"law": "B"}, Value: v(0.194), Status: StatusOK},
		{Name: "action_rollback_declared_ratio", Labels: map[string]string{"law": "C"}, Value: v(0.978), Status: StatusOK},
		{Name: "action_rollback_declared_ratio", Labels: map[string]string{"law": "D"}, Status: StatusTooFew, Samples: 2},
	}
	sys := m2Only()
	sys.CI, sys.STG, sys.Rollback, sys.PostRelease, sys.RollbackTiers = m2Of(rows)
	if sys.CI != matMet || sys.STG != matMet || sys.PostRelease != matMet || sys.Rollback != matNotMet {
		t.Fatalf("%+v", sys)
	}
	if sys.RollbackTiers != "B 0.194 / C 0.978 / signed 1" {
		t.Fatalf("tiers %q", sys.RollbackTiers)
	}
	rs := maturityRows(sys, []maturityLine{{Line: "a", Delivered: matMet, M2Held14d: matNotMet}}, w)
	a := lineAt(rs, "a")
	if got := levelOf(t, a); got != 1 || a.Labels["m2_rollback"] != "not_met" || a.Labels["m2_rollback_tiers"] != sys.RollbackTiers {
		t.Fatalf("level %d labels %v", got, a.Labels)
	}
	// Positive control: every tier at 1 meets it.
	_, _, rb, _, _ := m2Of(rows[3:4])
	if rb != matMet {
		t.Fatalf("all 1 = %s", rb)
	}
}

// The caps are taken apart from the line conditions here, so that each can
// be seen binding.
func TestMaturityTreeD10Cap(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	lines := []maturityLine{{Line: "a", Delivered: matMet, M2Held14d: matMet}}
	rs := maturityRows(allMet(), lines, w)
	if got := levelOf(t, lineAt(rs, "")); got != 4 || lineAt(rs, "").Labels["cap"] != "none" {
		t.Fatalf("uncapped tree %d %v", got, lineAt(rs, "").Labels)
	}
	sys := allMet()
	sys.D10Blocked = true
	rs = maturityRows(sys, lines, w)
	tree := lineAt(rs, "")
	if got := levelOf(t, tree); got != 3 || tree.Labels["cap"] != "d10" || tree.Labels["scope"] != "tree" {
		t.Fatalf("tree %d %v", got, tree.Labels)
	}
}

func TestMaturityTreeVerifyOverdueCap(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	lines := []maturityLine{{Line: "a", Delivered: matMet, M2Held14d: matMet}}
	sys := allMet()
	sys.D10Blocked = true
	sys.VerifyOverdueStreak = 8
	tree := lineAt(maturityRows(sys, lines, w), "")
	if got := levelOf(t, tree); got != 2 || tree.Labels["cap"] != "verify_overdue" {
		t.Fatalf("tree %d %v", got, tree.Labels)
	}
	// Positive control: 7 days is not more than 7.
	sys.D10Blocked, sys.VerifyOverdueStreak = false, 7
	tree = lineAt(maturityRows(sys, lines, w), "")
	if got := levelOf(t, tree); got != 4 || tree.Labels["cap"] != "none" {
		t.Fatalf("tree %d %v", got, tree.Labels)
	}
}

func TestMaturityTreeIsLowestLine(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	rs := maturityRows(m2Only(), []maturityLine{
		{Line: "b", Delivered: matMet, M2Held14d: matNotMet},
		{Line: "a", Delivered: matNotMet, M2Held14d: matNotMet},
		{Line: "c", Delivered: matUnmeasured, M2Held14d: matUnmeasured},
	}, w)
	if len(rs) != 4 || rs[0].Labels["line"] != "a" || rs[3].Labels["scope"] != "tree" {
		t.Fatalf("%+v", rs)
	}
	if lineAt(rs, "c").Status != StatusUnmeasured {
		t.Fatalf("c without items_delivered: %+v", lineAt(rs, "c"))
	}
	tree := lineAt(rs, "")
	if got := levelOf(t, tree); got != 0 || tree.Samples != 2 || tree.Labels["m1_delivered"] != "not_met" {
		t.Fatalf("tree %d samples %d %v", got, tree.Samples, tree.Labels)
	}
}

// Through the source: the daily records, the window's readings and the
// action records as the readout reads them.
func TestMaturityReadingsFromTheLedger(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	last := w.From.Add(12 * time.Hour)
	var recs []eventlog.Row
	for i := 0; i < maturityDays; i++ {
		day := w.From.In(Zone).AddDate(0, 0, -i)
		overdue := 0.0
		if i < 8 {
			overdue = 1
		}
		lines := map[string]any{
			"a": map[string]any{"verify_overdue": overdue, "items_delivered": 3.0},
			"b": map[string]any{"verify_overdue": 0.0, "items_delivered": 0.0},
		}
		if i == 0 {
			lines["c"] = map[string]any{"verify_overdue": 0.0}
		}
		recs = append(recs, eventlog.Row{Type: LedgerVerifyType, At: day.AddDate(0, 0, 1).Add(10 * time.Minute),
			Body: map[string]any{"day": day.Format(time.DateOnly), "lines": lines}})
	}
	var acts []actionrecord.Record
	for i := 0; i < 5; i++ {
		acts = append(acts, actionrecord.Record{ID: int64(i + 1), At: last, Law: "B", RegretState: actionrecord.RegretDeclared})
	}
	v := func(x float64) *float64 { return &x }
	out := []Reading{
		{Name: "ci_success_ratio", Labels: map[string]string{"pipeline": AllPipelines}, Value: v(0.9), Status: StatusOK},
		{Name: "main_to_prod_p50_seconds", Value: v(600), Status: StatusOK},
		{Name: "post_release_rework", Value: v(0), Status: StatusOK},
	}
	src := ledgerSource{
		ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
			if typ == LedgerVerifyType {
				return recs, nil
			}
			return nil, nil
		},
		latestByKey: func(string, string, time.Time) ([]eventlog.Row, error) { return nil, nil },
		actions:     listedActions(acts),
		d10:         func() (string, error) { return "BLOCKED", nil },
	}
	rs, err := src.maturityReadings(context.Background(), out, w)
	if err != nil {
		t.Fatal(err)
	}
	a := lineAt(rs, "a")
	if got := levelOf(t, a); got != 2 {
		t.Fatalf("a = %d: %s", got, a.Note)
	}
	// The days have no CI or deploy rows: each day's M2 is unmeasured, so
	// m3_m2_14d is too, while verify_overdue was non-zero on 8 of them.
	if a.Labels["m2_rollback_tiers"] != "B 1" || a.Labels["m3_m2_14d"] != "unmeasured" || a.Labels["m3_verify_overdue_14d"] != "not_met" ||
		a.Labels["m4_d10"] != "not_met" || a.Labels["m3_graduation"] != "unmeasured" {
		t.Fatalf("a labels %v", a.Labels)
	}
	if got := levelOf(t, lineAt(rs, "b")); got != 0 {
		t.Fatalf("b = %d", got)
	}
	if c := lineAt(rs, "c"); c.Status != StatusUnmeasured || c.Labels["m1_delivered"] != "unmeasured" {
		t.Fatalf("c %+v", c)
	}
	tree := lineAt(rs, "")
	if got := levelOf(t, tree); got != 0 || tree.Samples != 2 {
		t.Fatalf("tree %d %+v", got, tree)
	}

	// The d10.yaml that cannot be read: m4_d10 unmeasured and no d10 cap.
	src.d10 = func() (string, error) { return "", errors.New("no file") }
	rs, err = src.maturityReadings(context.Background(), out, w)
	if err != nil {
		t.Fatal(err)
	}
	if a := lineAt(rs, "a"); a.Labels["m4_d10"] != "unmeasured" {
		t.Fatalf("a labels %v", a.Labels)
	}
}

// The streak is read from the daily records: non-zero on the last 8 days
// caps the tree at 2; a day without a record ends it.
func TestMaturityVerifyOverdueStreakFromRecords(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	capped := func(nonZero, gap int) bool {
		var recs []eventlog.Row
		for i := 0; i < maturityDays; i++ {
			if i == gap {
				continue
			}
			day := w.From.In(Zone).AddDate(0, 0, -i)
			overdue := 0.0
			if i < nonZero {
				overdue = 2
			}
			recs = append(recs, eventlog.Row{Type: LedgerVerifyType, Body: map[string]any{"day": day.Format(time.DateOnly),
				"lines": map[string]any{"a": map[string]any{"verify_overdue": overdue, "items_delivered": 1.0}}}})
		}
		src := ledgerSource{
			ofType: func(typ string, _, _ time.Time) ([]eventlog.Row, error) {
				if typ == LedgerVerifyType {
					return recs, nil
				}
				return nil, nil
			},
			latestByKey: func(string, string, time.Time) ([]eventlog.Row, error) { return nil, nil },
		}
		rs, err := src.maturityReadings(context.Background(), nil, w)
		if err != nil {
			t.Fatal(err)
		}
		return strings.Contains(lineAt(rs, "").Note, "verify_overdue (non-zero")
	}
	if !capped(8, -1) {
		t.Fatal("8 non-zero days read no verify_overdue cap")
	}
	if capped(7, -1) || capped(8, 3) {
		t.Fatal("7 days, or 8 with a day unrecorded, read a verify_overdue cap")
	}
}
