package coord_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	// The bus's CI run events have their bodies declared where gate-cluster
	// writes them.
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/gatecluster"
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
	if n, err := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now); err != nil || n != 1 || said() != 1 {
		t.Fatalf("first spell: wrote %d, %d said, %v", n, said(), err)
	}
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now.Add(10*time.Minute)); n != 0 {
		t.Fatal("said twice in one spell")
	}
	// A new spell within the hour waits; past the hour it is said.
	beat = now.Add(-25 * time.Minute)
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now.Add(20*time.Minute)); n != 0 {
		t.Fatal("said again within the hour")
	}
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now.Add(70*time.Minute)); n != 1 || said() != 2 {
		t.Fatalf("new spell past the hour: wrote %d, %d said", n, said())
	}
	beat = now.Add(80 * time.Minute)
	linesRead = false
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now.Add(3*time.Hour)); n != 0 {
		t.Fatal("said with the ledger unread")
	}
	linesRead, sidesRead = true, false
	if n, _ := coord.FlagIdleTeams(ctx, db, sides, nil, nil, lines, nil, nil, now.Add(4*time.Hour)); n != 0 {
		t.Fatal("said with the sides unread")
	}
}

// Origin: 2026-12-05, letter m_01M93JK7M7 called a team stalled while its side
// waited on its commit's CI run (10-cockpit/I24). A side whose commit a CI run
// started on the bus and not finished tests is not idle; once the run
// finishes it is. Control: the same team with the run finished is said.
func TestASideWaitingOnItsCIRunIsNotAnIdleTeamPG(t *testing.T) {
	t.Parallel()
	_, db, _ := conclusionDB(t)
	sides := func(context.Context, time.Time) ([]coord.Side, bool) {
		return []coord.Side{{Thread: "local_ci_side", OpenedBy: "local_ci_opener", LastBeat: time.Now().Add(-time.Hour)}}, true
	}
	lines := func(context.Context, []string) (map[string][]coord.LineOpen, bool) {
		return map[string][]coord.LineOpen{"thread:local_ci_opener": {{Line: "8-2-comm-desk", Open: 3}}}, true
	}
	sha := "c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1c1"
	commits := func(context.Context) ([]coord.SessionCommit, bool) {
		return []coord.SessionCommit{{Session: "local_ci_side", SHA: sha}}, true
	}
	run := func(typ string, body map[string]any) {
		ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			_, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: "ci:ci-platform-wait1", Type: typ, Actor: "controller", Body: body})
			return err
		}))
	}
	run("ci.run.started", map[string]any{"run": "ci-platform-wait1", "commit": sha, "pipeline": "bifrost-ci-platform", "change": "created", "subject": "ci-platform-wait1@" + sha, "ref": "/api/v1/delivery/runs/ci-platform-wait1/steps"})
	now := time.Now()
	if n, err := coord.FlagIdleTeams(ctx, db, sides, nil, commits, lines, nil, nil, now); err != nil || n != 0 {
		t.Fatalf("a side waiting on CI was said idle: %d, %v", n, err)
	}
	run("ci.run.finished", map[string]any{"run": "ci-platform-wait1", "commit": sha, "pipeline": "bifrost-ci-platform", "change": "succeeded", "status": "True", "reason": "Succeeded", "subject": "ci-platform-wait1@" + sha, "ref": "/api/v1/delivery/runs/ci-platform-wait1/steps"})
	if n, err := coord.FlagIdleTeams(ctx, db, sides, nil, commits, lines, nil, nil, now.Add(time.Minute)); err != nil || n != 1 {
		t.Fatalf("the run finished, the team is not said: %d, %v", n, err)
	}
}
