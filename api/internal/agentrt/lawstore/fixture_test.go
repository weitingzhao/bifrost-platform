package lawstore_test

import (
	"context"
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/lawstore"
	// The card events' vocabulary (approval.card.executed), as the server
	// registers it.
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/cards"
)

// The ledger fixture of the law tests, which moved here from planstore on
// 2026-11-30 with the law code: a migrated, seeded database. The register is
// tested here on its own; a card's law as a plan item (the plan's half of
// the laws step) is tested where both halves are assembled
// (agentrt/integration lawplan_test.go).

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

// noPlans is the plan's side as the register's own tests see it: no law
// has a plan item (the plan's read is bound by the assembly, and the view
// with it is tested there: server agentrt_laws_test.go).
func noPlans(context.Context, eventlog.DB, []string) (map[string]lawstore.LawPlan, error) {
	return nil, nil
}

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
