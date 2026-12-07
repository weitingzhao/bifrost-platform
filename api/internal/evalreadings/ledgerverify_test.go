package evalreadings

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-06, 10-cockpit/S15 binds the ledger's verify counts and
// they cannot be replayed (a verification state depends on when the item
// was delivered and on readings then):
// the day's record is read for the window's last day, in all and by line.
func TestLedgerVerifyReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 7)
	if got := lastClosedDay(w.To); got != "2026-12-05" {
		t.Fatalf("last day of %v = %s", w.To, got)
	}
	rows := []eventlog.Row{
		{Type: LedgerVerifyType, Body: map[string]any{"day": "2026-12-04", "lines": map[string]any{"a": map[string]any{"verify_overdue": 9.0}}}},
		{Type: LedgerVerifyType, Body: map[string]any{"day": "2026-12-05", "taken_at": "2026-12-06T06:10:00Z", "lines": map[string]any{
			"a": map[string]any{"shipped_verifying": 2.0, "verify_overdue": 1.0},
			"b": map[string]any{"shipped_verifying": 0.0, "verify_overdue": 0.0},
			"c": map[string]any{"shipped_verifying": 3.0, "verify_overdue": 0.0},
		}}},
	}
	src := ledgerSource{ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
		if typ != LedgerVerifyType || !from.Before(w.To) || !to.After(w.To.Add(24*time.Hour)) {
			t.Fatalf("read %s [%v, %v)", typ, from, to)
		}
		return rows, nil
	}}
	rs, err := src.ledgerVerifyReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	by := map[string]float64{}
	for _, r := range rs {
		if r.Status != StatusOK {
			t.Fatalf("%+v", r)
		}
		by[r.Name+"|"+r.Labels["line"]] = *r.Value
	}
	want := map[string]float64{
		"ledger_shipped_verifying|": 5, "ledger_shipped_verifying|a": 2, "ledger_shipped_verifying|c": 3,
		"ledger_verify_overdue|": 1, "ledger_verify_overdue|a": 1,
	}
	if len(by) != len(want) {
		t.Fatalf("rows %v, want %v", by, want)
	}
	for k, v := range want {
		if by[k] != v {
			t.Errorf("%s = %v, want %v", k, by[k], v)
		}
	}
}

// Positive control of TestLedgerVerifyReadings: with no record of the
// window's last day both read unmeasured, not 0.
func TestLedgerVerifyReadingsNoRecord(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 6, 12, 0, 0, 0, time.UTC), 1)
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{{Body: map[string]any{"day": "2026-12-04"}}}, nil
	}}
	rs, err := src.ledgerVerifyReadings(w)
	if err != nil || len(rs) != 2 || rs[0].Status != StatusUnmeasured || rs[1].Status != StatusUnmeasured {
		t.Fatalf("%v %+v", err, rs)
	}
}

// The recorder writes the last closed day once: a second pass the same day
// reads nothing and writes nothing; a failed read writes nothing.
func TestRecordLedgerVerifyDaily(t *testing.T) {
	tdb := agentrttest.Migrated(t)
	pool := tdb.Pool(t, tdb.Runtime)
	ctx := context.Background()
	if _, err := actor.Seed(ctx, tdb.Connect(t, tdb.Owner)); err != nil {
		t.Fatal(err)
	}
	// The record's event time is the database's clock, so the test runs at
	// the real now: the window is the day before it.
	now := time.Now()
	if _, err := RecordLedgerVerifyDaily(ctx, pool, func(context.Context) (map[string]LineVerify, error) {
		return nil, errors.New("ledger down")
	}, now); err == nil {
		t.Fatal("a failed read wrote")
	}
	reads := 0
	read := func(context.Context) (map[string]LineVerify, error) {
		reads++
		return map[string]LineVerify{"a": {ShippedVerifying: 2, VerifyOverdue: 1}}, nil
	}
	for i := 0; i < 2; i++ {
		wrote, err := RecordLedgerVerifyDaily(ctx, pool, read, now.Add(time.Duration(i)*time.Second))
		if err != nil || wrote != (i == 0) {
			t.Fatalf("pass %d: wrote %v err %v", i, wrote, err)
		}
	}
	if reads != 1 {
		t.Fatalf("reads %d, want 1", reads)
	}
	w := ClosedWindow(now, 1)
	src := ledgerSource{ofType: func(typ string, from, to time.Time) ([]eventlog.Row, error) {
		return readTx(ctx, pool, func(tx pgx.Tx) ([]eventlog.Row, error) { return eventlog.OfType(ctx, tx, typ, from, to) })
	}}
	rs, err := src.ledgerVerifyReadings(w)
	if err != nil || len(rs) != 4 || *rs[0].Value != 2 {
		t.Fatalf("%v %+v", err, rs)
	}
}

// Origin: 2026-12-07, 5-approvals/I31 stage two changed what the ledger
// counts (platform 88142c381, on PROD 12-07 15:43 CT). The record of 12-06
// was taken before it and holds version 1's counts; the record of 12-07 is
// taken after it. Each reads the version it was counted by.
func TestLedgerVerifyVersionByTakenAt(t *testing.T) {
	rec := func(day, taken string) eventlog.Row {
		return eventlog.Row{Type: LedgerVerifyType, Body: map[string]any{"day": day, "taken_at": taken,
			"lines": map[string]any{"a": map[string]any{"shipped_verifying": 1.0}}}}
	}
	rows := []eventlog.Row{rec("2026-12-06", "2026-12-07T06:10:00Z"), rec("2026-12-07", "2026-12-08T06:10:00Z")}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) { return rows, nil }}
	for _, c := range []struct {
		to   time.Time
		want string
	}{
		{time.Date(2026, 12, 7, 12, 0, 0, 0, time.UTC), "1"},
		{time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), LedgerVerifyDefinitionVersion},
	} {
		rs, err := src.ledgerVerifyReadings(ClosedWindow(c.to, 1))
		if err != nil {
			t.Fatal(err)
		}
		if rs[0].Definition.Version != c.want || rs[0].Status != StatusOK {
			t.Fatalf("to %v: %+v", c.to, rs[0])
		}
	}
}
