package ledger_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/agentrttest"
	"github.com/weitingzhao/bifrost-platform/api/internal/ledger"
)

// Origin: 2026-12-05, 5-approvals/I12. A round and an item's round survive
// the event body (times to the second), so a round read back and written
// again is no new version; a second current round of a line is refused.
// Since 5-approvals/I41 (task m_01M977A6Q2, 2026-12-06) a round naming goals
// or standards is refused; since 5-approvals/I45 a goal is written
// standalone, noted in a round, and read back with it.
func TestRoundsWriteAndReadBack(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	rt := db.Pool(t, db.Runtime)
	a := actor.Writer{Actor: "thread:local_a", Token: "test"}
	seats := func(string) []string { return []string{"10-cockpit"} }
	start := time.Date(2026, 12, 4, 23, 26, 0, 987, time.UTC)
	r1 := ledger.Entry{ID: "10-cockpit/R1", Kind: ledger.KindRound, Title: "G2 first pass", Goals: []string{"10-cockpit/G2"}, Started: &start, DecidedBy: "m_1"}
	if _, err := ledger.Write(ctx, rt, seats, a, r1); err == nil {
		t.Fatal("a round naming a goal was written")
	}
	r1.Goals = nil
	r1.Standards = []string{"10-cockpit/S1"}
	if _, err := ledger.Write(ctx, rt, seats, a, r1); err == nil {
		t.Fatal("a round naming standards was written")
	}
	r1.Standards = nil
	if v, err := ledger.Write(ctx, rt, seats, a, r1); err != nil || v.Version != 1 {
		t.Fatalf("R1: %+v %v", v, err)
	}
	all, _ := ledger.Read(ctx, rt)
	got := all["10-cockpit/R1"]
	if got.Started == nil || !got.Started.Equal(start.Truncate(time.Second)) || got.DecidedBy != "m_1" || len(got.Goals) != 0 {
		t.Fatalf("R1 read back: %+v", got.Entry)
	}
	if v, err := ledger.Write(ctx, rt, seats, a, got.Entry); err != nil || v.Version != 1 {
		t.Fatalf("R1 read back and written again: %+v %v", v, err)
	}
	if _, err := ledger.Write(ctx, rt, seats, a, ledger.Entry{ID: "10-cockpit/G2", Kind: ledger.KindGoal, Title: "engine", NotedIn: "10-cockpit/R9"}); err == nil {
		t.Fatal("a goal noted in a round the ledger does not hold was written")
	}
	if v, err := ledger.Write(ctx, rt, seats, a, ledger.Entry{ID: "10-cockpit/G2", Kind: ledger.KindGoal, Title: "engine", NotedIn: "10-cockpit/R1"}); err != nil || v.Version != 1 {
		t.Fatalf("G2: %+v %v", v, err)
	}
	if all, _ := ledger.Read(ctx, rt); all["10-cockpit/G2"].NotedIn != "10-cockpit/R1" {
		t.Fatalf("G2 read back: %+v", all["10-cockpit/G2"].Entry)
	}
	r2start := start.Add(10 * time.Hour)
	r2 := ledger.Entry{ID: "10-cockpit/R2", Kind: ledger.KindRound, Title: "timeline", Started: &r2start}
	if _, err := ledger.Write(ctx, rt, seats, a, r2); err == nil {
		t.Fatal("a second current round was written")
	}
	// Positive control for the refusal above: once R1 ended, R2 starts.
	r1e := got.Entry
	r1e.Ended = &r2start
	if _, err := ledger.Write(ctx, rt, seats, a, r1e); err != nil {
		t.Fatalf("end R1: %v", err)
	}
	if _, err := ledger.Write(ctx, rt, seats, a, r2); err != nil {
		t.Fatalf("R2 after R1 ended: %v", err)
	}
	it := ledger.Entry{ID: "10-cockpit/I2", Kind: ledger.KindItem, Title: "engine", Work: []string{"LANE-UIENGINE"}, Round: "10-cockpit/R2"}
	if _, err := ledger.Write(ctx, rt, seats, a, it); err != nil {
		t.Fatalf("item in R2: %v", err)
	}
	all, _ = ledger.Read(ctx, rt)
	if all["10-cockpit/I2"].Round != "10-cockpit/R2" {
		t.Fatalf("item round read back: %+v", all["10-cockpit/I2"].Entry)
	}
	it.Round = "10-cockpit/R9"
	if _, err := ledger.Write(ctx, rt, seats, a, it); err == nil {
		t.Fatal("an item named a round that is not written")
	}
}

// Origin: 2026-12-05, 10-cockpit/I24. A round's expected_close and a
// standard's expected_by and deferred_to survive the event body: read back
// and written again they make no new version.
func TestPlanDatesWriteAndReadBack(t *testing.T) {
	t.Parallel()
	ctx := context.Background()
	db := agentrttest.MigratedWith(t, "seeded", func(ctx context.Context, owner *pgx.Conn) error {
		_, err := actor.Seed(ctx, owner)
		return err
	})
	rt := db.Pool(t, db.Runtime)
	a := actor.Writer{Actor: "thread:local_a", Token: "test"}
	seats := func(string) []string { return []string{"10-cockpit"} }
	closeAt := time.Date(2026, 12, 8, 18, 0, 0, 0, time.UTC)
	for _, e := range []ledger.Entry{
		{ID: "10-cockpit/R3", Kind: ledger.KindRound, Title: "next", ExpectedClose: &closeAt},
		{ID: "10-cockpit/S5", Kind: ledger.KindStandard, Title: "s", ExpectedBy: &closeAt, DeferredTo: "10-cockpit/R3"},
	} {
		if _, err := ledger.Write(ctx, rt, seats, a, e); err != nil {
			t.Fatalf("%s: %v", e.ID, err)
		}
	}
	all, _ := ledger.Read(ctx, rt)
	r, s := all["10-cockpit/R3"], all["10-cockpit/S5"]
	if r.ExpectedClose == nil || !r.ExpectedClose.Equal(closeAt) || s.ExpectedBy == nil || s.DeferredTo != "10-cockpit/R3" {
		t.Fatalf("read back: %+v / %+v", r.Entry, s.Entry)
	}
	for _, e := range []ledger.Entry{r.Entry, s.Entry} {
		if v, err := ledger.Write(ctx, rt, seats, a, e); err != nil || v.Version != 1 {
			t.Fatalf("%s written again: %+v %v", e.ID, v, err)
		}
	}
	// A standard deferred to a round not written is refused.
	if _, err := ledger.Write(ctx, rt, seats, a, ledger.Entry{ID: "10-cockpit/S6", Kind: ledger.KindStandard, Title: "s", DeferredTo: "10-cockpit/R9"}); err == nil {
		t.Fatal("deferred_to an unwritten round was written")
	}
}
