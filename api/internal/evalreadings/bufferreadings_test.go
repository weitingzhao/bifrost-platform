package evalreadings

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/bus/registry"
)

// Origin: 2026-12-07, the two-wheel plan (company coordinator, organisation
// v5 3.2) asks for the buffer between the wheels to be seen: overdue
// verifications, and how long what the governance wheel puts in a Backlog
// waits (5-approvals/I48 computes them). The record of the window's last day
// is read; waits are its taken_at less each item's since.
func TestBufferReadings(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC), 1)
	taken := time.Date(2026, 12, 9, 6, 10, 0, 0, time.UTC)
	lines := map[string]any{
		"a": map[string]any{"shipped_verifying": 0, "verify_overdue": 0, "buffer": LineBuffer{
			Overdue: 2, OverdueBy: map[string]int{"12-audit": 1, "a": 1},
			Backlog: []BacklogItem{
				{ID: "a/I1", Class: "verification_short", Since: taken.Add(-10 * time.Hour)},
				{ID: "a/I2", Class: "other", Since: taken.Add(-2 * time.Hour)},
				{ID: "a/I3", Class: "other", Since: taken.Add(-4 * time.Hour)},
			}}.body()},
		"b": map[string]any{"buffer": LineBuffer{Backlog: []BacklogItem{
			{ID: "b/I9", Class: "audit", Since: taken.Add(-30 * time.Hour)},
			{ID: "b/I8", Class: "verification_short", Since: taken.Add(-20 * time.Hour)},
		}}.body()},
	}
	rec := map[string]any{"day": "2026-12-08", "taken_at": taken.Format(time.RFC3339), "lines": lines}
	// Through JSON, as the event ledger keeps it: numbers come back float64.
	raw, _ := json.Marshal(rec)
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{{Type: LedgerVerifyType, Body: body}}, nil
	}}
	rs, err := src.bufferReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	got := map[string]float64{}
	for _, r := range rs {
		k := r.Name + "|" + r.Labels["line"] + "|" + r.Labels["verifier"] + "|" + r.Labels["origin"]
		if r.Value != nil {
			got[k] = *r.Value
		} else {
			got[k] = -1
		}
		if r.Definition.Version != BufferDefinitionVersion {
			t.Fatalf("%+v", r)
		}
	}
	want := map[string]float64{
		"buffer_verify_overdue|||": 2, "buffer_verify_overdue|a||": 2,
		"buffer_verify_overdue||12-audit|": 1, "buffer_verify_overdue||a|": 1,
		"buffer_backlog_items|||":                   5,
		"buffer_backlog_items|||verification_short": 2, "buffer_backlog_items|||audit": 1, "buffer_backlog_items|||other": 2,
		"buffer_backlog_items|a||verification_short": 1, "buffer_backlog_items|a||other": 2,
		"buffer_backlog_items|b||audit": 1, "buffer_backlog_items|b||verification_short": 1,
		"buffer_backlog_wait_p50_hours|||": 10, "buffer_backlog_wait_max_hours|||": 30,
		"buffer_backlog_wait_p50_hours|||verification_short": 15, "buffer_backlog_wait_max_hours|||verification_short": 20,
		"buffer_backlog_wait_p50_hours|||audit": 30, "buffer_backlog_wait_max_hours|||audit": 30,
		"buffer_backlog_wait_p50_hours|||other": 3, "buffer_backlog_wait_max_hours|||other": 4,
	}
	if len(got) != len(want) {
		t.Fatalf("rows %v\nwant %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %v, want %v", k, got[k], v)
		}
	}
}

// Positive control of TestBufferReadings: a record kept before the buffers
// were (no buffer in any line) reads unmeasured, not zero.
func TestBufferReadingsOldRecord(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{{Type: LedgerVerifyType, Body: map[string]any{"day": "2026-12-07", "taken_at": "2026-12-08T06:10:00Z",
			"lines": map[string]any{"a": map[string]any{"verify_overdue": 1.0}}}}}, nil
	}}
	rs, err := src.bufferReadings(w)
	if err != nil || len(rs) != 4 {
		t.Fatalf("%v %+v", err, rs)
	}
	for _, r := range rs {
		if r.Status != StatusUnmeasured || !strings.Contains(r.Note, "holds no buffers") {
			t.Fatalf("%+v", r)
		}
	}
}

// Origin: 2026-12-08, the recorder's body carried a top-level "buffered" the
// bus contract does not declare; the store refused every write and the record
// of 12-07 was not kept until the fix. The body, buffers included, keeps to
// the contract, checked without a database (the recorder's own test needs one
// and skips without AGENTRT_TEST_PG).
func TestLedgerVerifyBodyKeepsTheContract(t *testing.T) {
	now := time.Date(2026, 12, 8, 6, 10, 0, 0, time.UTC)
	body := ledgerVerifyBody("2026-12-07", now, map[string]LineVerify{
		"a": {ShippedVerifying: 1, Buffer: &LineBuffer{Overdue: 1, OverdueBy: map[string]int{"12-audit": 1},
			Backlog: []BacklogItem{{ID: "a/I1", Class: "audit", Since: now.Add(-time.Hour)}}}},
		"b": {VerifyOverdue: 2, ItemsDelivered: 3},
	})
	if err := eventlog.CheckBody(LedgerVerifyType, body); err != nil {
		t.Fatal(err)
	}
	// items_delivered (maturity_level's M1) rides inside lines, not on top.
	if b, _ := body["lines"].(map[string]any)["b"].(map[string]any); b["items_delivered"] != 3 {
		t.Fatalf("line b = %v", b)
	}
	if err := registry.Agree(LedgerVerifyType); err != nil {
		t.Fatal(err)
	}
	if !hasBuffers(body) {
		t.Fatal("a body with a line's buffer reads as holding none")
	}
}

// Origin: 2026-12-08, 5-approvals' letter m_01M9AJ2MP7: until 932e6ed17 reached
// PROD (10:38Z) Buffers found no verification, so the record of 12-07 says 0
// overdue though nothing was looked at. A record taken before then reads
// buffer_verify_overdue unmeasured; its Backlog readings stand.
func TestBufferReadingsVerifyOverdueBeforeTheFix(t *testing.T) {
	w := ClosedWindow(time.Date(2026, 12, 8, 12, 0, 0, 0, time.UTC), 1)
	taken := time.Date(2026, 12, 8, 6, 42, 0, 0, time.UTC)
	rec := map[string]any{"day": "2026-12-07", "taken_at": taken.Format(time.RFC3339), "lines": map[string]any{
		"a": map[string]any{"buffer": LineBuffer{Backlog: []BacklogItem{{ID: "a/I1", Class: "other", Since: taken.Add(-5 * time.Hour)}}}.body()},
	}}
	raw, _ := json.Marshal(rec)
	var body map[string]any
	if err := json.Unmarshal(raw, &body); err != nil {
		t.Fatal(err)
	}
	src := ledgerSource{ofType: func(string, time.Time, time.Time) ([]eventlog.Row, error) {
		return []eventlog.Row{{Type: LedgerVerifyType, Body: body}}, nil
	}}
	rs, err := src.bufferReadings(w)
	if err != nil {
		t.Fatal(err)
	}
	overdue, items := 0, false
	for _, r := range rs {
		switch r.Name {
		case "buffer_verify_overdue":
			overdue++
			if r.Status != StatusUnmeasured || r.Value != nil || !strings.Contains(r.Note, "932e6ed17") {
				t.Fatalf("%+v", r)
			}
		case "buffer_backlog_items":
			if r.Labels == nil {
				items = r.Status == StatusOK && *r.Value == 1
			}
		}
	}
	if overdue != 1 || !items {
		t.Fatalf("overdue rows %d, backlog ok %v: %+v", overdue, items, rs)
	}
}
