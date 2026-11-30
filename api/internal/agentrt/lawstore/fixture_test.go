package lawstore_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/planstore"
	// The card events' vocabulary (approval.card.executed), as the server
	// registers it.
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/cards"
)

// The ledger fixture of the law tests, which moved here from planstore on
// 2026-11-30 with the law code: a migrated, seeded database with one round
// of the plan, the newest, so an executed card's law becomes its item there
// (planstore.RecordLaws, the plan's half of the loop).

var ctx = context.Background()

func ok(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func seedOnly(ctx context.Context, owner *pgx.Conn) error {
	seeded, err := actor.Seed(ctx, owner)
	if err == nil && !seeded {
		err = errors.New("seed did nothing on an empty database")
	}
	return err
}

// root is the plan round the world makes.
const root = "R2"

type world struct {
	db *agentrttest.DB
	rt *pgx.Conn
}

// newWorld is a migrated, seeded database.
func newWorld(t *testing.T) *world {
	t.Helper()
	db := agentrttest.MigratedWith(t, "seeded", seedOnly)
	return &world{db: db, rt: db.Connect(t, db.Runtime)}
}

// newKernelWorld is newWorld with round R2 of the plan.
func newKernelWorld(t *testing.T) *world {
	t.Helper()
	w := newWorld(t)
	ok(t, eventlog.InTx(ctx, w.rt, func(tx pgx.Tx) error {
		_, err := planstore.CreatePlanNode(ctx, tx, "controller", planstore.PlanNode{ID: root, Kind: "round", Label: "2", Title: "round 2", Root: root})
		return err
	}))
	return w
}

func (w *world) chainHolds(t *testing.T, stream string) {
	t.Helper()
	if _, err := eventlog.VerifyStream(ctx, w.rt, stream); err != nil {
		t.Fatalf("%s: %v", stream, err)
	}
}

func (w *world) count(t *testing.T, q string, args ...any) int {
	t.Helper()
	var n int
	ok(t, w.rt.QueryRow(ctx, q, args...).Scan(&n))
	return n
}
