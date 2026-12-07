package coord_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares seat.task.overdue
)

// 2026-12-03, LANE-COMMTASK: a task letter past its need_by showed as expired
// or overdue on the tasks route, and nobody was told; the sender learned only
// by reading the route. Expired (unread) and overdue (claimed, undelivered)
// are picked; queued, delivered and cancelled tasks are not.
func TestOnlyExpiredAndOverdueClaimedTasksArePicked(t *testing.T) {
	nb := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	ts := []coord.Task{
		{ID: "a", State: "expired", NeedBy: &nb},
		{ID: "b", State: "claimed", Overdue: true, NeedBy: &nb},
		{ID: "c", State: "claimed"},
		{ID: "d", State: "queued"},
		{ID: "e", State: "delivered", NeedBy: &nb},
		{ID: "f", State: "cancelled", NeedBy: &nb},
	}
	got := coord.OverdueTasks(ts)
	if len(got) != 2 || got[0].ID != "a" || got[0].Reason != "expired" || got[1].ID != "b" || got[1].Reason != "overdue" {
		t.Fatalf("picked %+v, want a expired and b overdue", got)
	}
}

// The body matches the registered shape; a reason outside the two is refused
// (positive control for the reason pattern).
func TestTheOverdueTaskBodyMatchesTheRegistry(t *testing.T) {
	nb := time.Date(2026, 12, 3, 12, 0, 0, 0, time.UTC)
	ot := coord.OverdueTask{Task: coord.Task{ID: "m_01M8WZ3TEC5HPQCHK0RC0MXCXA", From: "thread:local_a", To: "seat:8-2-comm-desk", NeedBy: &nb}, Reason: "overdue"}
	if err := eventlog.CheckBody(coord.TaskOverdueType, coord.TaskOverdueBody(ot)); err != nil {
		t.Fatalf("body refused: %v", err)
	}
	ot.Reason = "late"
	if err := eventlog.CheckBody(coord.TaskOverdueType, coord.TaskOverdueBody(ot)); err == nil {
		t.Fatal("a reason outside expired|overdue was accepted")
	}
}

func taskLetter(t *testing.T, needBy time.Time) []byte {
	t.Helper()
	b, err := json.Marshal(map[string]any{"v": 1, "type": "task", "summary": "do it",
		"task": map[string]any{"task": "do it", "repo": "bifrost-platform", "acceptance": "go test ./...", "need_by": needBy.UTC().Format(time.RFC3339)}})
	ok2(t, err)
	return b
}

// Each task past its need_by is said once per reason, however often the
// watch runs; a task with time left is not said.
func TestAnOverdueTaskIsSaidOncePG(t *testing.T) {
	t.Parallel()
	_, pool, a := conclusionDB(t)
	now := time.Now()
	unread, err := coord.SendMessage(ctx, pool, a, "owner", "note", taskLetter(t, now.Add(time.Hour)), "")
	ok2(t, err)
	_, err = coord.SendMessage(ctx, pool, a, "owner", "note", taskLetter(t, now.Add(48*time.Hour)), "")
	ok2(t, err)
	later := now.Add(2 * time.Hour)
	n1, err := coord.FlagOverdueTasks(ctx, pool, nil, later)
	ok2(t, err)
	n2, err := coord.FlagOverdueTasks(ctx, pool, nil, later.Add(10*time.Minute))
	ok2(t, err)
	if n1 != 1 || n2 != 0 {
		t.Fatalf("said %d then %d for %s, want 1 then 0", n1, n2, unread)
	}
	var got map[string]any
	ok2(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		r, said, err := eventlog.Last(ctx, tx, "taskwatch:"+unread+":expired")
		if err == nil && !said {
			t.Errorf("no event on the expired stream of %s", unread)
		}
		got = r.Body
		return err
	}))
	if got["subject"] != a.Actor || got["reason"] != "expired" {
		t.Fatalf("body %v, want subject %s reason expired", got, a.Actor)
	}
}
