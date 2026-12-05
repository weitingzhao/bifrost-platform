package coord_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// Origin: approvals line's letter m_01M92Y7E3NE4G3D1AQG0PRMKP0, 2026-12-05
// (5-approvals/I11): the ledger asks who sent the open tasks a Codex thread
// is doing. The desk names the executor in reply to the order; while the
// task is open the line that sent it is read back, once delivered nothing.
// Positive control: the first read, before the delivery.
func TestOpenTasksExecutedByReadsTheSenderWhileOpenPG(t *testing.T) {
	t.Parallel()
	_, db, _ := conclusionDB(t)
	line := actor.Writer{Actor: "thread:local_exec_line", Token: "fixture"}
	desk := actor.Writer{Actor: "thread:local_exec_desk", Token: "fixture"}
	const codex = "thread:01a244bd-0000-75d0-a2f8-25048d32ebd9"
	for _, w := range []actor.Writer{line, desk} {
		_, _, err := artifact.UploadArtifact(ctx, db, w, "message", "text/plain", []byte("register "+w.Actor))
		ok(t, err)
	}
	send := func(w actor.Writer, to, kind string, env map[string]any) string {
		body, err := json.Marshal(env)
		ok(t, err)
		id, err := coord.SendMessage(ctx, db, w, to, kind, body, "")
		ok(t, err)
		return id
	}
	taskID := send(line, desk.Actor, "handover", map[string]any{"v": 1, "type": "task", "summary": "do it",
		"task": map[string]any{"task": "t", "repo": "bifrost-platform", "acceptance": "go test ./..."}})
	send(desk, line.Actor, "note", map[string]any{"v": 1, "type": "note", "summary": "taken", "reply_to": taskID, "executor": codex})

	got, err := coord.OpenTasksExecutedBy(ctx, db, codex, time.Now())
	ok(t, err)
	if len(got) != 1 || got[0] != line.Actor {
		t.Fatalf("open: %v", got)
	}
	got, err = coord.OpenTasksExecutedBy(ctx, db, desk.Actor, time.Now())
	ok(t, err)
	if len(got) != 0 {
		t.Fatalf("the desk is not the executor once it named one: %v", got)
	}

	send(desk, line.Actor, "handover", map[string]any{"v": 1, "type": "deliver", "summary": "done", "task_id": taskID})
	got, err = coord.OpenTasksExecutedBy(ctx, db, codex, time.Now())
	ok(t, err)
	if len(got) != 0 {
		t.Fatalf("delivered: %v", got)
	}
	if _, err := coord.OpenTasksExecutedBy(ctx, db, "roster:3-ci", time.Now()); err == nil {
		t.Fatalf("a roster address read as a thread")
	}
}
