package coord_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/artifact"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/coord"
)

// Origin: task m_01M92N7S937BYQA8BFS4WAXH5P, 2026-12-05: a seat moved from
// thread A to thread B; A's unread letters and the task A sent stayed with
// A. With the succession A to B, B reads A's unread letters (each still
// addressed to A), acknowledges them, and its verdict settles A's task.
func TestASeatsPresentThreadReadsAndAnswersForTheOldPG(t *testing.T) {
	t.Parallel()
	_, db, sender := conclusionDB(t)
	old := actor.Writer{Actor: "thread:local_succ_old", Token: "fixture"}
	cur := actor.Writer{Actor: "thread:local_succ_new", Token: "fixture"}
	for _, w := range []actor.Writer{old, cur} {
		_, _, err := artifact.UploadArtifact(ctx, db, w, "message", "text/plain", []byte("register "+w.Actor))
		ok(t, err)
	}
	succ := coord.Successors{old.Actor: cur.Actor}
	also := succ.Predecessors(cur.Actor)

	// A's task to the sender, delivered by it.
	task, err := json.Marshal(map[string]any{"v": 1, "type": "task", "summary": "do it",
		"task": map[string]any{"task": "t", "repo": "bifrost-platform", "acceptance": "go test ./..."}})
	ok(t, err)
	taskID, err := coord.SendMessage(ctx, db, old, sender.Actor, "handover", task, "")
	ok(t, err)
	deliver, err := json.Marshal(map[string]any{"v": 1, "type": "deliver", "summary": "done", "task_id": taskID})
	ok(t, err)
	_, err = coord.SendMessage(ctx, db, sender, old.Actor, "note", deliver, "")
	ok(t, err)
	letter, err := coord.SendMessage(ctx, db, sender, old.Actor, "ask", []byte("to the old thread"), "")
	ok(t, err)

	// Without also B reads nothing; with it, A's two letters, addressed to A.
	mine, err := coord.Unread(ctx, db, cur, 100)
	ok(t, err)
	if len(mine) != 0 {
		t.Fatalf("B's own inbox: %+v", mine)
	}
	mail, err := coord.Unread(ctx, db, cur, 100, also...)
	ok(t, err)
	if len(mail) != 2 || mail[1].ID != letter || mail[1].To != old.Actor {
		t.Fatalf("B's inbox with A's: %+v", mail)
	}
	if _, err := coord.AckMessages(ctx, db, cur, []string{letter}); err == nil {
		t.Fatalf("B acknowledged A's letter without the succession")
	}
	done, err := coord.AckMessages(ctx, db, cur, []string{letter}, also...)
	ok(t, err)
	if len(done) != 1 {
		t.Fatalf("ack: %v", done)
	}

	// B's verdict on A's delivered task.
	verdict, err := json.Marshal(map[string]any{"v": 1, "type": "note", "summary": "accepted", "task_id": taskID, "verdict": "accepted"})
	ok(t, err)
	_, err = coord.SendMessage(ctx, db, cur, sender.Actor, "note", verdict, "")
	ok(t, err)
	tasks, err := coord.ReadTasks(ctx, db, cur.Actor, false, time.Now(), succ, nil)
	ok(t, err)
	if len(tasks) != 1 || tasks[0].ID != taskID || tasks[0].State != "accepted" {
		t.Fatalf("B's tasks: %+v", tasks)
	}
	tasks, err = coord.ReadTasks(ctx, db, old.Actor, false, time.Now(), nil, nil)
	ok(t, err)
	if len(tasks) != 1 || tasks[0].State != "delivered" {
		t.Fatalf("A's tasks with no succession: %+v", tasks)
	}
}
