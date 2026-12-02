package auditstore

import (
	"context"
	"fmt"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
)

// 2026-12-02, TD-602: GET /audit saw only the ConfigMap document's last 500
// records. Rows are kept past 500, read newest first in pages, and cannot be
// changed afterwards (the append-only trigger is the control).
func TestAuditRowsAreKeptPast500AndReadInPages(t *testing.T) {
	ctx := context.Background()
	db := agentrttest.Migrated(t)
	pool := db.Pool(t, db.Runtime)
	at := time.Date(2026, 12, 2, 15, 0, 0, 0, time.UTC)
	for i := 0; i < 501; i++ {
		if err := Insert(ctx, pool, Row{RecordedAt: at.Add(time.Duration(i) * time.Second), Process: "api", Actor: "owner",
			Role: "admin", Origin: "human", Action: fmt.Sprintf("act_%d", i), Status: "ok"}); err != nil {
			t.Fatal(err)
		}
	}
	page, more, err := List(ctx, pool, 0, 500)
	if err != nil || len(page) != 500 || !more || page[0].Action != "act_500" {
		t.Fatalf("first page: %d rows, more=%v, first=%v, err=%v", len(page), more, page[0].Action, err)
	}
	rest, more, err := List(ctx, pool, page[len(page)-1].ID, 500)
	if err != nil || len(rest) != 1 || more || rest[0].Action != "act_0" {
		t.Fatalf("second page: %v more=%v err=%v", rest, more, err)
	}
	if _, err := pool.Exec(ctx, `UPDATE agentrt.audit_record SET status='changed'`); err == nil {
		t.Fatal("an audit row was changed")
	}
}

func TestClipKeepsRunesWhole(t *testing.T) {
	if got := clip("ab中", 4); got != "ab" {
		t.Fatalf("clip = %q", got)
	}
}
