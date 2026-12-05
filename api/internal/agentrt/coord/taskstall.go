package coord

import (
	"context"
	"log/slog"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// A task with no need_by has no alarm while it waits: the thread it went to
// may finish one piece of work and stop with the task still queued or
// claimed, and nobody hears of it until someone looks (task
// m_01M92R8KMZYR7N7TQCP7X3YXVH, 2026-12-05: three stops in one night, each
// found only when the Owner asked). The stall watch reads the open tasks and
// each taker's newest sign of life (a heartbeat, a letter read or sent, a
// commit); a taker quiet for TaskStallAfter has its task said stalled once,
// which wakes the sender and the taker (subscriptions task-stalled-to-*).
// The same task is said again only after the taker moved and went quiet
// again: the stream is keyed by the taker's last sign.

// TaskStalledType is the registered event (bus/registry rocket.yaml).
const TaskStalledType = "seat.task.stalled"

// TaskStallAfter is how long a taker may be quiet with an open task before
// the task reads as stalled.
const TaskStallAfter = 20 * time.Minute

// taskStallEvery is how often the stall watch reads.
const taskStallEvery = 5 * time.Minute

// Activity is each given thread's newest sign of life; a thread left out
// showed none in the time the signs cover. read is false when no source of
// signs could be read: nothing is then judged.
type Activity func(ctx context.Context, threads []string) (last map[string]time.Time, read bool)

// Stall is what the stall watch says of an open task: whether its taker is
// working (a sign within TaskStallAfter) or stalled (none, and the task is
// older than that), and the taker's last sign.
type Stall struct {
	TakerLastSign *time.Time `json:"taker_last_sign,omitempty"`
	Working       bool       `json:"working"`
	Stalled       bool       `json:"stalled"`
	QuietMinutes  int64      `json:"quiet_minutes,omitempty"`
}

// StallOf judges an open task at now from its taker's last sign (nil: none).
func StallOf(t Task, last *time.Time, now time.Time) Stall {
	s := Stall{TakerLastSign: last}
	if !t.Open() {
		return s
	}
	quiet := t.At
	if last != nil && last.After(quiet) {
		quiet = *last
	}
	if last != nil && now.Sub(*last) <= TaskStallAfter {
		s.Working = true
		return s
	}
	if now.Sub(quiet) > TaskStallAfter {
		s.Stalled, s.QuietMinutes = true, int64(now.Sub(quiet)/time.Minute)
	}
	return s
}

// WithStalls fills each open task's Stall from its taker's signs: those of
// the thread that sits the taker's seat now (succ.Of).
func WithStalls(tasks []Task, last map[string]time.Time, now time.Time, succ Successors) {
	for i := range tasks {
		var at *time.Time
		if x, ok := last[succ.Of(tasks[i].To)]; ok {
			at = &x
		}
		st := StallOf(tasks[i], at, now)
		if tasks[i].Open() {
			tasks[i].Stall = &st
		}
	}
}

// Takers are the threads that sit the receivers' seats of the open tasks now.
func Takers(tasks []Task, succ Successors) []string {
	seen := map[string]bool{}
	var out []string
	for _, t := range tasks {
		if to := succ.Of(t.To); t.Open() && !seen[to] {
			seen[to] = true
			out = append(out, to)
		}
	}
	return out
}

// TaskStalledBody is the event body: its subject is the sender, and
// on_behalf_of the taker, each the thread that sits its seat now, so the
// subscription table wakes both (to: subject and to: requester).
func TaskStalledBody(t Task, s Stall, succ Successors) map[string]any {
	b := map[string]any{"task_id": t.ID, "sender": t.From, "taker": t.To, "state": t.State,
		"quiet_minutes": strconv.FormatInt(s.QuietMinutes, 10), "subject": succ.Of(t.From), "ref": "/api/v1/agentrt/tasks?state=stalled",
		"change": "stalled", "on_behalf_of": succ.Of(t.To)}
	if s.TakerLastSign != nil {
		b["taker_last_sign"] = s.TakerLastSign.UTC().Format(time.RFC3339)
	}
	return b
}

// stallStream is the task's stream for one quiet spell of its taker.
func stallStream(t Task, s Stall) string {
	key := "none"
	if s.TakerLastSign != nil {
		key = strconv.FormatInt(s.TakerLastSign.Unix(), 10)
	}
	return "taskstall:" + t.ID + ":" + key
}

// FlagStalledTasks writes seat.task.stalled once for each open task whose
// taker is quiet, per quiet spell, as the controller; it returns how many it
// wrote. With no signs read it writes nothing.
func FlagStalledTasks(ctx context.Context, db eventlog.DB, activity Activity, succ Successors, now time.Time) (int, error) {
	var tasks []Task
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		ls, err := readTaskLetters(ctx, tx, nil, now.Add(-TaskWindow))
		tasks = TasksOf(ls, now, succ)
		return err
	}); err != nil {
		return 0, err
	}
	takers := Takers(tasks, succ)
	if len(takers) == 0 {
		return 0, nil
	}
	last, read := activity(ctx, takers)
	if !read {
		return 0, nil
	}
	WithStalls(tasks, last, now, succ)
	n := 0
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		n = 0
		for _, t := range tasks {
			if t.Stall == nil || !t.Stall.Stalled {
				continue
			}
			stream := stallStream(t, *t.Stall)
			if err := eventlog.LockStream(ctx, tx, stream); err != nil {
				return err
			}
			if _, said, err := eventlog.Last(ctx, tx, stream); err != nil {
				return err
			} else if said {
				continue
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: TaskStalledType, Actor: StatusBoard, Body: TaskStalledBody(t, *t.Stall, succ)}); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// StartStallWatch reads the open tasks every taskStallEvery until ctx ends
// (the workers: one writer of the ledger's taskstall streams); succ gives
// the seats' successions as they stand (nil: none).
func StartStallWatch(ctx context.Context, db func() eventlog.DB, activity Activity, succ func() Successors) {
	if activity == nil {
		return
	}
	safego.Go("bus-task-stall-watch", func() {
		tick := time.NewTicker(taskStallEvery)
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
			var s Successors
			if succ != nil {
				s = succ()
			}
			if n, err := FlagStalledTasks(ctx, d, activity, s, time.Now()); err != nil {
				slog.Warn("bus task stall watch: not read", "error", err)
			} else if n > 0 {
				slog.Info("bus task stall watch: tasks said stalled", "count", n)
			}
		}
	})
}

// MailSigns is each thread's newest sign in its mailbox: the latest letter
// it acknowledged or sent; a thread with neither is left out.
func MailSigns(ctx context.Context, db eventlog.DB, threads []string) (map[string]time.Time, error) {
	out := map[string]time.Time{}
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT a, max(at) FROM (
		    SELECT to_actor_id AS a, max(acked_at) AS at FROM agentrt.message WHERE to_actor_id = ANY($1) AND acked_at IS NOT NULL GROUP BY 1
		    UNION ALL
		    SELECT from_actor_id, max(created_at) FROM agentrt.message WHERE from_actor_id = ANY($1) GROUP BY 1) x GROUP BY a`, threads)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			var a string
			var at time.Time
			if err := rows.Scan(&a, &at); err != nil {
				return err
			}
			out[a] = at
		}
		return rows.Err()
	})
	return out, err
}
