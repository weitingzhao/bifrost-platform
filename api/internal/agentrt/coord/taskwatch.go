package coord

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// A task past its need_by wakes whoever sent it, once per task and reason:
// expired (nobody read it in time) or overdue (read, not delivered in time).
// The subscription table (task-overdue-to-sender) delivers the wake to the
// event's subject, the sender.

// TaskOverdueType is the registered event (bus/registry rocket.yaml).
const TaskOverdueType = "seat.task.overdue"

// taskWatchEvery is how often the open tasks are read.
const taskWatchEvery = 10 * time.Minute

// OverdueTask is a task past its need_by and why.
type OverdueTask struct {
	Task
	Reason string // expired or overdue
}

// OverdueTasks picks the tasks past their need_by: expired, or claimed and
// not delivered.
func OverdueTasks(tasks []Task) []OverdueTask {
	var out []OverdueTask
	for _, t := range tasks {
		switch {
		case t.State == "expired":
			out = append(out, OverdueTask{t, "expired"})
		case t.State == "claimed" && t.Overdue:
			out = append(out, OverdueTask{t, "overdue"})
		}
	}
	return out
}

// TaskOverdueBody is the event body of an overdue task; its subject is the
// sender, whom the wake goes to.
func TaskOverdueBody(t OverdueTask) map[string]any {
	return map[string]any{"task_id": t.ID, "sender": t.From, "taker": t.To, "need_by": t.NeedBy.UTC().Format(time.RFC3339),
		"reason": t.Reason, "subject": t.From, "ref": "/api/v1/agentrt/tasks", "change": t.Reason}
}

// FlagOverdueTasks writes seat.task.overdue once for each task and reason
// OverdueTasks picks (a stream per task and reason, taskwatch:<id>:<reason>),
// as the controller; it returns how many it wrote.
func FlagOverdueTasks(ctx context.Context, db eventlog.DB, mates LineMates, now time.Time) (int, error) {
	n := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		n = 0
		ls, err := readTaskLetters(ctx, tx, nil, now.Add(-TaskWindow))
		if err != nil {
			return err
		}
		for _, t := range OverdueTasks(TasksOf(ls, now, nil, mates)) {
			stream := "taskwatch:" + t.ID + ":" + t.Reason
			if err := eventlog.LockStream(ctx, tx, stream); err != nil {
				return err
			}
			if _, said, err := eventlog.Last(ctx, tx, stream); err != nil {
				return err
			} else if said {
				continue
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: TaskOverdueType, Actor: StatusBoard, Body: TaskOverdueBody(t)}); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// StartTaskWatch reads the task letters every taskWatchEvery until ctx ends
// (the workers: one writer of the ledger's taskwatch streams); mates are
// the lines' threads, whose cancel or new priority stands for the sender's.
func StartTaskWatch(ctx context.Context, db func() eventlog.DB, mates func() LineMates) {
	safego.Go("bus-task-watch", func() {
		tick := time.NewTicker(taskWatchEvery)
		defer tick.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-tick.C:
			}
			d := db()
			if d == nil {
				continue
			}
			if n, err := FlagOverdueTasks(ctx, d, matesNow(mates), time.Now()); err != nil {
				slog.Warn("bus task watch: not read", "error", err)
			} else if n > 0 {
				slog.Info("bus task watch: tasks said overdue", "count", n)
			}
		}
	})
}
