package coord_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: task m_01M93A5YYV9SMYG3032KS9NFWQ (as
// TestATeamIsIdleWhenEverySideStoppedWithNothingQueued). An idle team with
// open items is said to its opener once per idle spell, not again within the
// hour, again for a new spell an hour on; nothing with the ledger or the
// sides unread.
func TestAnIdleTeamIsSaidToItsOpenerOncePerSpellPG(t *testing.T) {
	t.Parallel()
	_, db, _ := conclusionDB(t)
	opener := "thread:local_team_opener"
	beat := time.Now().Add(-time.Hour)
	sidesRead := true
	sides := func(context.Context, time.Time) ([]coord.Side, bool) {
		return []coord.Side{{Thread: "local_team_side", OpenedBy: "local_team_opener", LastBeat: beat}}, sidesRead
	}
	linesRead := true
	lines := func(_ context.Context, threads []string) (map[string][]coord.LineOpen, bool) {
		return map[string][]coord.LineOpen{opener: {{Line: "10-cockpit", Open: 7}}}, linesRead
	}
	said := func() int {
		var n int
		ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_type = $1 AND body_json->>'subject' = $2`, coord.TeamIdleType, opener).Scan(&n)
		}))
		return n
	}
	now := time.Now()
	if n, err := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now); err != nil || n != 1 || said() != 1 {
		t.Fatalf("first spell: wrote %d, %d said, %v", n, said(), err)
	}
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now.Add(10*time.Minute)); n != 0 {
		t.Fatal("said twice in one spell")
	}
	// A new spell within the hour waits; past the hour it is said.
	beat = now.Add(-25 * time.Minute)
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now.Add(20*time.Minute)); n != 0 {
		t.Fatal("said again within the hour")
	}
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now.Add(70*time.Minute)); n != 1 || said() != 2 {
		t.Fatalf("new spell past the hour: wrote %d, %d said", n, said())
	}
	beat = now.Add(80 * time.Minute)
	linesRead = false
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now.Add(3*time.Hour)); n != 0 {
		t.Fatal("said with the ledger unread")
	}
	linesRead, sidesRead = true, false
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, lines, nil, now.Add(4*time.Hour)); n != 0 {
		t.Fatal("said with the sides unread")
	}
}
