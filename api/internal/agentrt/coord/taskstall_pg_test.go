package coord_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: task m_01M92R8KMZYR7N7TQCP7X3YXVH, 2026-12-05 (as
// TestAnOpenTasksTakerIsWorkingOrStalled). A task whose taker is quiet is
// said stalled once, to wake its sender and its taker; not again while the
// taker stays quiet; again after it moved and went quiet again; never once
// it is delivered.
func TestAStalledTaskIsSaidOncePerQuietSpellPG(t *testing.T) {
	t.Parallel()
	_, db, sender := conclusionDB(t)
	taker := actor.Writer{Actor: "thread:local_stall_taker", Token: "fixture"}
	_, _, err := artifact.UploadArtifact(ctx, db, taker, "message", "text/plain", []byte("register the taker"))
	ok(t, err)
	body, err := json.Marshal(map[string]any{"v": 1, "type": "task", "summary": "do it",
		"task": map[string]any{"task": "t", "repo": "bifrost-platform", "acceptance": "go test ./..."}})
	ok(t, err)
	taskID, err := coord.SendMessage(ctx, db, sender, taker.Actor, "handover", body, "")
	ok(t, err)

	var sign *time.Time
	activity := func(_ context.Context, threads []string) (map[string]time.Time, bool) {
		if sign == nil {
			return map[string]time.Time{}, true
		}
		return map[string]time.Time{taker.Actor: *sign}, true
	}
	now := time.Now().Add(30 * time.Minute)
	said := func() int {
		var n int
		ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
			return tx.QueryRow(ctx, `SELECT count(*) FROM agentrt.event WHERE event_type = $1 AND body_json->>'task_id' = $2`, coord.TaskStalledType, taskID).Scan(&n)
		}))
		return n
	}
	n, err := coord.FlagStalledTasks(ctx, db, activity, nil, nil, nil, now)
	ok(t, err)
	if n != 1 || said() != 1 {
		t.Fatalf("first quiet spell: wrote %d, %d said", n, said())
	}
	ok(t, eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var subject, behalf string
		if err := tx.QueryRow(ctx, `SELECT body_json->>'subject', body_json->>'on_behalf_of' FROM agentrt.event WHERE event_type = $1 AND body_json->>'task_id' = $2`,
			coord.TaskStalledType, taskID).Scan(&subject, &behalf); err != nil {
			return err
		}
		if subject != sender.Actor || behalf != taker.Actor {
			t.Errorf("wakes %s and %s", subject, behalf)
		}
		return nil
	}))
	if n, _ := coord.FlagStalledTasks(ctx, db, activity, nil, nil, nil, now.Add(10*time.Minute)); n != 0 {
		t.Fatalf("said again in the same quiet spell")
	}
	// Working: no word.
	moved := now.Add(15 * time.Minute)
	sign = &moved
	if n, _ := coord.FlagStalledTasks(ctx, db, activity, nil, nil, nil, moved.Add(5*time.Minute)); n != 0 {
		t.Fatalf("said while the taker works")
	}
	// Quiet again: said again.
	if n, _ := coord.FlagStalledTasks(ctx, db, activity, nil, nil, nil, moved.Add(40*time.Minute)); n != 1 || said() != 2 {
		t.Fatalf("second quiet spell: wrote %d, %d said", n, said())
	}
	// Signs not read: nothing judged.
	if n, _ := coord.FlagStalledTasks(ctx, db, func(context.Context, []string) (map[string]time.Time, bool) { return nil, false }, nil, nil, nil, moved.Add(3*time.Hour)); n != 0 {
		t.Fatalf("said with no signs read")
	}
	// Delivered: never again.
	deliver, err := json.Marshal(map[string]any{"v": 1, "type": "deliver", "summary": "done", "task_id": taskID})
	ok(t, err)
	_, err = coord.SendMessage(ctx, db, taker, sender.Actor, "note", deliver, "")
	ok(t, err)
	if n, _ := coord.FlagStalledTasks(ctx, db, activity, nil, nil, nil, moved.Add(5*time.Hour)); n != 0 {
		t.Fatalf("said after delivery")
	}
}
