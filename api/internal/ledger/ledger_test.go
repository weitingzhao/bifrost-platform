package ledger_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/ledger"
)

// Origin: the lines' ledgers into the system (decision 2026-12-02). A line
// writes only its own entries; an unchanged write is not a new version; a
// changed one is the next version, and the read answers the newest.
func TestWriteIsTheLinesOwnAndVersioned(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	rt := db.Pool(t, db.Runtime)
	a := actor.Writer{Actor: "thread:local_a", Token: "test"}
	b := actor.Writer{Actor: "thread:local_b", Token: "test"}
	seats := func(actor string) []string {
		if actor == "thread:local_a" {
			return []string{"5-approvals"}
		}
		return nil
	}
	item := ledger.Entry{ID: "5-approvals/I1", Line: "5-approvals", Kind: ledger.KindItem, Title: "cards as rows", Work: []string{"TD-602"}}
	v, err := ledger.Write(ctx, rt, seats, a, item)
	if err != nil || v.Version != 1 {
		t.Fatalf("first write: %+v %v", v, err)
	}
	if _, err = ledger.Write(ctx, rt, seats, b, item); !errors.Is(err, ledger.ErrNotYours) {
		t.Fatalf("another line wrote: %v", err)
	}
	if v, err = ledger.Write(ctx, rt, seats, a, item); err != nil || v.Version != 1 {
		t.Fatalf("unchanged write: %+v %v", v, err)
	}
	// Positive control for the line above: a changed entry is version 2.
	item.Title = "approval cards as rows"
	if v, err = ledger.Write(ctx, rt, seats, a, item); err != nil || v.Version != 2 {
		t.Fatalf("changed write: %+v %v", v, err)
	}
	all, err := ledger.Read(ctx, rt)
	if err != nil || all["5-approvals/I1"].Title != "approval cards as rows" || all["5-approvals/I1"].Version != 2 {
		t.Fatalf("read: %+v %v", all, err)
	}
	// An id outside the line's shape is refused before anything is read.
	bad := item
	bad.ID = "3-ci/I1"
	if _, err = ledger.Write(ctx, rt, seats, a, bad); err == nil {
		t.Fatal("an id of another line was written")
	}
}
