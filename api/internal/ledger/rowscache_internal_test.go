package ledger

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
)

// Origin: PROD 2026-12-11, GET /ledger/lines 7.4 s at the 90th percentile:
// each ledger page read every row again. The rows kept are read again once an
// entry is written, so a page never shows an entry's older version.
func TestRowsCacheReadsAgainOnceAnEntryIsWritten(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	pool := db.Pool(t, db.Runtime)
	seats := func(string) []string { return []string{"5-approvals"} }
	e := Entry{ID: "5-approvals/I1", Line: "5-approvals", Kind: KindItem, Title: "one"}
	write := func() {
		t.Helper()
		if _, err := Write(ctx, pool, seats, actor.Writer{Actor: "thread:local_a", Token: "test"}, e); err != nil {
			t.Fatal(err)
		}
	}
	c := &RowsCache{}
	read := func() int {
		t.Helper()
		rows, err := c.read(ctx, pool)
		if err != nil {
			t.Fatal(err)
		}
		return len(rows)
	}
	write()
	if n := read(); n != 1 {
		t.Fatalf("first read: %d rows", n)
	}
	// Nothing written: the kept rows answer (a marker put in them is seen).
	c.rows = append(c.rows, c.rows[0])
	if n := read(); n != 2 {
		t.Fatalf("unchanged ledger was read again: %d rows", n)
	}
	// Positive control: a write is read.
	e.Title = "two"
	write()
	rows, err := c.read(ctx, pool)
	if err != nil || len(rows) != 2 {
		t.Fatalf("after a write: %d rows %v", len(rows), err)
	}
	if latest, _ := fold(rows); latest[e.ID].Title != "two" {
		t.Fatalf("after a write the page reads %q", latest[e.ID].Title)
	}
}
