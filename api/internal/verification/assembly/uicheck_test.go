package assembly

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/uicheck"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the registered bodies
)

// Origin: R0E s7 could not be read on 2026-12-02: the pin's moves and blocks
// were only in the process log. What the loop emits is the body the register
// declares for ci.uistable.moved and ci.uistable.blocked (the check Append
// runs), and a field the register does not take is refused (control).
func TestTheUICheckEmitsTheRegisteredBodies(t *testing.T) {
	const ui, plt, stable = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "1111111111111111111111111111111111111111", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
	for kind, fields := range map[string]map[string]any{
		uicheck.Moved: {"ui_commit": ui, "run": "ui-check-aaaaaaaaaaaa-11111111+ci-frontend-ui-x1", "platform_commit": plt,
			"version": "0.72.3", "head_seen_at": "2026-12-02T09:01:00Z", "moved_at": "2026-12-02T09:20:00Z"},
		uicheck.Blocked: {"ui_commit": ui, "run": "ui-check-aaaaaaaaaaaa-11111111", "platform_commit": plt,
			"stable_commit": stable, "head_seen_at": "2026-12-02T09:01:00Z", "blocked_at": "2026-12-02T09:20:00Z"},
	} {
		typ, body := uiStableEvent(kind, fields)
		if err := eventlog.CheckBody(typ, body); err != nil {
			t.Errorf("%s: %v", typ, err)
		}
		body["extra"] = "x"
		if err := eventlog.CheckBody(typ, body); err == nil {
			t.Errorf("%s: a field the register does not take passed", typ)
		}
	}
	// The first pin: no stable commit, no version.
	typ, body := uiStableEvent(uicheck.Moved, map[string]any{"ui_commit": ui, "run": "r", "platform_commit": plt, "moved_at": "2026-12-02T09:20:00Z"})
	if err := eventlog.CheckBody(typ, body); err != nil {
		t.Errorf("a move without version or head_seen_at: %v", err)
	}
}

// Origin: R0E s7 (2026-12-02): with no ledger, or for a kind the register
// has no event for, the emit says so and writes nothing; the loop logs it and
// goes on.
func TestTheUICheckEmitWithNoLedgerFails(t *testing.T) {
	if err := emitUIStable(context.Background(), nil, uicheck.Moved, map[string]any{}); err == nil {
		t.Fatal("no ledger and no error")
	}
	if err := emitUIStable(context.Background(), nil, "started", map[string]any{}); err == nil || !strings.Contains(err.Error(), "not \"started\"") {
		t.Fatalf("a kind the register has no event for: %v", err)
	}
}

// Origin: R0E s7 (2026-12-02): a move and a block written by the loop's emit
// land in the ledger as the controller, on one stream, and read back by type
// over a window, which is how the evaluation readout reads them.
func TestTheUICheckEmitWritesTheLedger(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	if _, err := actor.Seed(ctx, db.Connect(t, db.Owner)); err != nil {
		t.Fatal(err)
	}
	pool := db.Pool(t, db.Runtime)
	const ui, plt = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "1111111111111111111111111111111111111111"
	if err := emitUIStable(ctx, pool, uicheck.Blocked, map[string]any{"ui_commit": ui, "run": "ui-check-a", "platform_commit": plt,
		"head_seen_at": "2026-12-02T09:01:00Z", "blocked_at": "2026-12-02T09:20:00Z"}); err != nil {
		t.Fatal(err)
	}
	if err := emitUIStable(ctx, pool, uicheck.Moved, map[string]any{"ui_commit": ui, "run": "ui-check-b", "platform_commit": plt,
		"version": "0.72.3", "head_seen_at": "2026-12-02T09:30:00Z", "moved_at": "2026-12-02T09:50:00Z"}); err != nil {
		t.Fatal(err)
	}
	// Control: a body the register refuses is not written.
	if err := emitUIStable(ctx, pool, uicheck.Moved, map[string]any{"ui_commit": "short", "run": "r", "platform_commit": plt, "moved_at": "2026-12-02T09:50:00Z"}); err == nil {
		t.Fatal("a ui commit that is not 40 hex characters was written")
	}
	tx, err := pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(ctx) }()
	for typ, run := range map[string]string{"ci.uistable.moved": "ui-check-b", "ci.uistable.blocked": "ui-check-a"} {
		rows, err := eventlog.OfType(ctx, tx, typ, time.Now().Add(-time.Hour), time.Now().Add(time.Hour))
		if err != nil {
			t.Fatal(err)
		}
		if len(rows) != 1 || rows[0].Actor != "controller" || rows[0].Stream != uiStableStream || rows[0].Body["run"] != run || rows[0].Body["subject"] != ui {
			t.Errorf("%s: %+v", typ, rows)
		}
	}
}
