package evalreadings

import (
	"context"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// The ledger's verify counts: an item's Verification.State (verifying,
// overdue) depends on when it was delivered and on readings at the time
// asked, so a past day cannot be recomputed. The platform keeps
// one record per Chicago day instead (ledger.verify.daily), taken after the
// day ends, and the readings ledger_shipped_verifying and
// ledger_verify_overdue read the record of the window's last day.

// LedgerVerifyDefinitionVersion is the version of ledger_shipped_verifying
// and ledger_verify_overdue. 2: the delivered items by Verification.State,
// done ones included; 1 counted open items by stage, which a short reading
// held open (5-approvals/I31).
const LedgerVerifyDefinitionVersion = "2"

// ledgerVerifyV2At is when version 2 finished on PROD (platform 88142c381,
// run bifrost-deliver-platform-prod-1796679711, 12-07 15:43:10 CT): a record
// taken before it holds version 1's counts and reads version 1.
var ledgerVerifyV2At = time.Date(2026, 12, 7, 21, 43, 10, 0, time.UTC)

// LedgerVerifyType and LedgerVerifyStream are the daily record's event type
// and stream (bus registry ledger.verify.daily).
const (
	LedgerVerifyType   = "ledger.verify.daily"
	LedgerVerifyStream = "ledger-verify-daily"
)

// ledgerVerifyEvery is how often the recorder looks for a day not yet kept.
const ledgerVerifyEvery = 10 * time.Minute

// LineVerify is one line's verify counts, as the ledger rollup has them,
// its delivered items (ledger rollup ItemsDelivered, what GET /ledger/lines
// reports as items_delivered; maturity_level's M1) and its buffers (nil: not
// read; the record then holds none).
type LineVerify struct {
	ShippedVerifying int
	VerifyOverdue    int
	ItemsDelivered   int
	Buffer           *LineBuffer
}

// LineVerifies reads every line's verify counts now.
type LineVerifies func(ctx context.Context) (map[string]LineVerify, error)

var verifyWriter = actor.Writer{Actor: "controller"}

// lastClosedDay is the Chicago day before now's, as YYYY-MM-DD.
func lastClosedDay(now time.Time) string {
	n := now.In(Zone)
	return time.Date(n.Year(), n.Month(), n.Day()-1, 12, 0, 0, 0, Zone).Format(time.DateOnly)
}

// RecordLedgerVerifyDaily keeps the counts read now as the record of the
// Chicago day that ended last, unless that day has one: true when it wrote.
// The counts are read after the day ended, so they are the ledger as the
// recorder found it then (taken_at says when), not at midnight.
func RecordLedgerVerifyDaily(ctx context.Context, db eventlog.DB, read LineVerifies, now time.Time) (bool, error) {
	day := lastClosedDay(now)
	var have bool
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		have, err = eventlog.Has(ctx, tx, LedgerVerifyStream, LedgerVerifyType, map[string]string{"day": day})
		return err
	})
	if err != nil || have {
		return false, err
	}
	counts, err := read(ctx)
	if err != nil {
		return false, err
	}
	body := ledgerVerifyBody(day, now, counts)
	wrote := false
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		if err := actor.Ensure(ctx, tx, verifyWriter, false); err != nil {
			return err
		}
		if err := eventlog.LockStream(ctx, tx, LedgerVerifyStream); err != nil {
			return err
		}
		dup, err := eventlog.Has(ctx, tx, LedgerVerifyStream, LedgerVerifyType, map[string]string{"day": day})
		if err != nil || dup {
			return err
		}
		_, err = eventlog.Append(ctx, tx, eventlog.Event{Stream: LedgerVerifyStream, Type: LedgerVerifyType, Actor: verifyWriter.Actor, Body: body})
		wrote = err == nil
		return err
	})
	return wrote, err
}

// ledgerVerifyBody is the record's body as the bus contract declares it
// (registry rocket.yaml ledger.verify.daily): a line's buffers ride inside
// lines; a top-level key outside the contract makes the store refuse the
// whole record (12-08: "does not take [buffered]", the day of 12-07 unwritten
// until the fix).
func ledgerVerifyBody(day string, now time.Time, counts map[string]LineVerify) map[string]any {
	lines := map[string]any{}
	for l, c := range counts {
		line := map[string]any{"shipped_verifying": c.ShippedVerifying, "verify_overdue": c.VerifyOverdue, "items_delivered": c.ItemsDelivered}
		if c.Buffer != nil {
			line["buffer"] = c.Buffer.body()
		}
		lines[l] = line
	}
	return map[string]any{"subject": day, "ref": "/api/v1/bus/events?type=" + LedgerVerifyType, "change": "recorded", "day": day, "taken_at": now.UTC().Format(time.RFC3339), "lines": lines}
}

// RunLedgerVerifyDaily records each Chicago day once, looking every
// ledgerVerifyEvery until ctx ends. A day the platform was down through is
// recorded late (taken_at says when) or, past the next day, not at all; its
// readings then read unmeasured.
func RunLedgerVerifyDaily(ctx context.Context, db eventlog.DB, read LineVerifies) {
	tick := time.NewTicker(ledgerVerifyEvery)
	defer tick.Stop()
	for {
		if _, err := RecordLedgerVerifyDaily(ctx, db, read, time.Now()); err != nil && ctx.Err() == nil {
			slog.Warn("ledger verify daily", "err", err)
		}
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
		}
	}
}

// ledgerVerifyReadings: ledger_shipped_verifying and ledger_verify_overdue
// as the record of the window's last Chicago day has them, in all and per
// line. A state, not a count over the window. No record of that day leaves
// both unmeasured.
func (s ledgerSource) ledgerVerifyReadings(w Window) ([]Reading, error) {
	d := def("event ledger "+LedgerVerifyType+" (one per Chicago day, the ledger rollup per line as the recorder read it after the day ended; api/internal/ledger LineRollups)",
		"state at the window's last day, not a count over it: the delivered items whose verification state is verifying (ledger_shipped_verifying) or overdue (ledger_verify_overdue), done ones included, one row in all and one per line (labels.line); the note says when the record was taken")
	d.Version, d.Code = LedgerVerifyDefinitionVersion, "api/internal/evalreadings/ledgerverify.go"
	d.Rule += "; a record taken before " + ledgerVerifyV2At.Format(time.RFC3339) + " reads version 1"
	d1 := def(d.Source, "state at the window's last day, not a count over it: the open items whose stage is shipped_verifying (ledger_shipped_verifying) or verify_overdue (ledger_verify_overdue), one row in all and one per line (labels.line); the note says when the record was taken")
	d1.Version, d1.Code = "1", d.Code
	names := [2]string{"ledger_shipped_verifying", "ledger_verify_overdue"}
	keys := [2]string{"shipped_verifying", "verify_overdue"}
	day := lastClosedDay(w.To)
	unmeasured := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: names[0], Unit: "count", Window: w, Definition: d, Note: note}, false),
			finish(Reading{Name: names[1], Unit: "count", Window: w, Definition: d, Note: note}, false),
		}
	}
	// The record of day D is written after D ends; two days on covers a
	// late one.
	rows, err := s.ofType(LedgerVerifyType, w.To.Add(-time.Hour), w.To.Add(48*time.Hour))
	if err != nil {
		return nil, fmt.Errorf("%s: %w", LedgerVerifyType, err)
	}
	var rec map[string]any
	for _, r := range rows {
		if str(r.Body, "day") == day {
			rec = r.Body
			break
		}
	}
	if rec == nil {
		return unmeasured("no " + LedgerVerifyType + " record of " + day), nil
	}
	if at, ok := instant(rec, "taken_at"); ok && at.Before(ledgerVerifyV2At) {
		d = d1
	}
	lines, _ := rec["lines"].(map[string]any)
	ids := make([]string, 0, len(lines))
	for l := range lines {
		ids = append(ids, l)
	}
	sort.Strings(ids)
	note := "record of " + day + " taken at " + str(rec, "taken_at")
	var out []Reading
	for i, name := range names {
		total, by := 0, map[string]int{}
		for _, l := range ids {
			c, _ := lines[l].(map[string]any)
			n := intOf(c[keys[i]])
			total += n
			if n > 0 {
				by[l] = n
			}
		}
		var parts []string
		for _, l := range ids {
			if by[l] > 0 {
				parts = append(parts, fmt.Sprintf("%s %d", l, by[l]))
			}
		}
		all := finish(Reading{Name: name, Value: count(total), Unit: "count", Samples: total, Window: w, Definition: d,
			Note: strings.TrimSuffix(note+"; "+strings.Join(parts, ", "), "; ")}, false)
		measuredZero(&all)
		out = append(out, all)
		for _, l := range ids {
			if by[l] == 0 {
				continue
			}
			out = append(out, finish(Reading{Name: name, Labels: map[string]string{"line": l}, Value: count(by[l]), Unit: "count",
				Samples: by[l], Window: w, Definition: d, Note: note}, false))
		}
	}
	return out, nil
}

// intOf reads a JSON number as an int (0 when it is none).
func intOf(v any) int {
	switch n := v.(type) {
	case float64:
		return int(n)
	case int:
		return n
	case int64:
		return int(n)
	}
	return 0
}
