package coord

// Task letters: work one line hands another (a Codex run, a desk on another
// machine) as a letter of type task, so who owes whom what stays in one
// place, the mailbox (LANE-COMMTASK). A task letter carries a work order;
// its state is not stored but read from the letters about it:
//
//	queued     sent, not read
//	claimed    read by its receiver (one receiver per address today)
//	delivered  its receiver sent a deliver letter naming it in task_id
//	accepted   its sender's verdict, on the delivery or, the work seen
//	           done, before one
//	returned   its sender's verdict on the delivery
//	cancelled  its sender's verdict cancelled, sent before it was read
//	withdrawn  its sender's verdict withdrawn, sent before a delivery: the
//	           sender closes a task its receiver read but will not deliver
//	expired    past need_by and still not read
//
// Its sender's word (verdict, priority) may come from any thread of the
// sender's line: the seats it sits, a temporary visit for the seat it works
// for (LineMates, from the roster). A later letter of its sender naming it
// in task_id with a priority changes its priority while it is queued. A letter of its receiver naming it (in
// task_id, or in reply_to as the work desk's "taken" note does) with an
// executor names the thread doing the work (a Codex run the desk started);
// OpenTasksExecutedBy reads it back for the ledger's seat check (LAW-5). Expiry and overdue are read against the
// task's own need_by, not the four hours of an ask (seat.ask.overdue counts
// kind ask; a task is stored as kind handover).

import (
	"context"
	"encoding/json"
	"sort"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	writer "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/actor"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
)

// TaskWindow is how far back the task letters are read.
const TaskWindow = 30 * 24 * time.Hour

// TaskSpec is the work order (the work desk's order v2 fields).
type TaskSpec struct {
	Task       string   `json:"task"`
	Repo       string   `json:"repo"`
	Acceptance string   `json:"acceptance"`
	Grade      string   `json:"grade,omitempty"`
	NeedBy     string   `json:"need_by,omitempty"`
	Priority   string   `json:"priority,omitempty"`
	Needs      []string `json:"needs,omitempty"`
	Context    []string `json:"context,omitempty"`
	// Scope is the path prefixes inside Repo the work may change, as its
	// sender stated them; nil when not stated.
	Scope    []string `json:"scope,omitempty"`
	Budget   string   `json:"budget,omitempty"`
	Executor string   `json:"executor,omitempty"`
}

// Task is one task letter with its state as read now.
type Task struct {
	ID       string     `json:"task_id"`
	From     string     `json:"from"`
	To       string     `json:"to"`
	Summary  string     `json:"summary"`
	Spec     TaskSpec   `json:"spec"`
	At       time.Time  `json:"at"`
	ReadAt   *time.Time `json:"read_at"`
	State    string     `json:"state"`
	Priority string     `json:"priority"`
	NeedBy   *time.Time `json:"need_by"`
	// Overdue is an open task past its need_by.
	Overdue bool `json:"overdue"`
	// Late is a queued task unread longer than MailUnheardAfter.
	Late bool `json:"late"`
	// Position is the place in its receiver's queue (1 first), for a queued task.
	Position int `json:"position,omitempty"`
	// WaitedSeconds is from sending to delivery, to a verdict given without
	// one or, open, to this read.
	WaitedSeconds int64      `json:"waited_seconds"`
	Delivery      string     `json:"delivery,omitempty"`
	DeliveredAt   *time.Time `json:"delivered_at,omitempty"`
	Verdict       string     `json:"verdict,omitempty"`
	VerdictAt     *time.Time `json:"verdict_at,omitempty"`
	// Cost is what the receiver's first deliver letter for it says it cost
	// (its deliver.cost part), masked for secrets; empty when no deliver
	// letter of its receiver says.
	Cost string `json:"cost,omitempty"`
	// Unverified is what the same letter says was not verified (its
	// deliver.unverified part), masked and empty as Cost is.
	Unverified string `json:"unverified,omitempty"`
	// Executor is the thread doing the work: the last thread its receiver
	// named in an executor letter before the task closed; its receiver when
	// none was named.
	Executor string `json:"executor,omitempty"`
	// CancelLate is a cancel its sender sent after the task was read: the
	// receiver had it already, so it stands as claimed; withdrawn closes it.
	CancelLate bool `json:"cancel_late,omitempty"`
	// StatusAt is the newest status letter its receiver sent about it while
	// it was open: the receiver's word that it waits on something (StallOf).
	StatusAt *time.Time `json:"status_at,omitempty"`
	// Stall is the stall watch's reading of an open task's taker, when the
	// read had the takers' signs (StallOf).
	Stall *Stall `json:"stall,omitempty"`
}

// Open says whether a task still waits on its receiver.
func (t Task) Open() bool { return t.State == "queued" || t.State == "claimed" }

var priorityRank = map[string]int{"urgent": 0, "normal": 1, "whenever": 2}

// taskLetter is what the reading needs of a letter's envelope.
type taskLetter struct {
	id, from, to string
	at           time.Time
	readAt       *time.Time
	typ          string
	summary      string
	taskID       string
	replyTo      string
	executor     string
	verdict      string
	priority     string
	spec         *TaskSpec
	cost         string
	unverified   string
}

func parseTaskLetter(l *taskLetter, body []byte) {
	var env struct {
		Version  int       `json:"v"`
		Type     string    `json:"type"`
		Summary  string    `json:"summary"`
		TaskID   string    `json:"task_id"`
		Verdict  string    `json:"verdict"`
		Priority string    `json:"priority"`
		Task     *TaskSpec `json:"task"`
		ReplyTo  string    `json:"reply_to"`
		Executor string    `json:"executor"`
		Deliver  *struct {
			Cost       string `json:"cost"`
			Unverified string `json:"unverified"`
		} `json:"deliver"`
	}
	if json.Unmarshal(body, &env) != nil || env.Version != 1 {
		return
	}
	l.typ, l.summary, l.verdict, l.priority, l.spec = env.Type, env.Summary, env.Verdict, env.Priority, env.Task
	if env.Deliver != nil {
		l.cost = strings.TrimSpace(env.Deliver.Cost)
		l.unverified = strings.TrimSpace(env.Deliver.Unverified)
	}
	if envelopeMessageID.MatchString(env.TaskID) {
		l.taskID = env.TaskID
	}
	if envelopeMessageID.MatchString(env.ReplyTo) {
		l.replyTo = env.ReplyTo
	}
	if writer.KindOf(env.Executor) == "thread" {
		l.executor = env.Executor
	}
}

// ReadTasks reads the task letters to or from an actor in the last
// TaskWindow, each with its state; open keeps those still waiting on their
// receiver. Queued tasks are ranked per receiver: priority, then age.
//
// succ are the seats' successions (Roster.Successors): the tasks of the
// threads whose seats actor sits now are its tasks too, and a letter of a
// seat's present thread acts for the thread that sent or took the task.
// mates (Roster.LineMates) are the threads that share a line: their letters
// are read too, so a verdict one of them gives on a task actor sent counts
// (TasksOf), while the tasks listed stay actor's own.
func ReadTasks(ctx context.Context, db eventlog.DB, actor string, open bool, now time.Time, succ Successors, mates LineMates) ([]Task, error) {
	if writer.KindOf(actor) == "" {
		return nil, eventlog.Invalid("%q is not an actor name", actor)
	}
	var ls []taskLetter
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		var err error
		ls, err = readTaskLetters(ctx, tx, append(append([]string{actor}, succ.Predecessors(actor)...), mates.Peers(actor)...), now.Add(-TaskWindow))
		return err
	})
	if err != nil {
		return nil, err
	}
	var out []Task
	for _, t := range TasksOf(ls, now, succ, mates) {
		// A mate's letters were read for its verdicts: its own tasks are not actor's.
		if (succ.Same(t.From, actor) || succ.Same(t.To, actor)) && (!open || t.Open()) {
			out = append(out, t)
		}
	}
	return out, nil
}

// readTaskLetters reads the letters since then that may be or name a task
// (kinds handover and note with a v1 envelope), oldest first: to or from
// one of actors, or every actor's when actors is empty.
func readTaskLetters(ctx context.Context, tx pgx.Tx, actors []string, since time.Time) ([]taskLetter, error) {
	if actors == nil {
		actors = []string{}
	}
	rows, err := tx.Query(ctx, `SELECT m.message_id, m.from_actor_id, m.to_actor_id, m.created_at, m.acked_at, b.body
	  FROM agentrt.message m JOIN agentrt.artifact_blob b ON b.artifact_id = m.body_artifact_id
	  WHERE m.created_at >= $1 AND (cardinality($2::text[]) = 0 OR m.from_actor_id = ANY($2) OR m.to_actor_id = ANY($2))
	    AND m.message_kind IN ('handover', 'note')
	  ORDER BY m.created_at, m.message_id`, since, actors)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ls []taskLetter
	for rows.Next() {
		var l taskLetter
		var body []byte
		if err := rows.Scan(&l.id, &l.from, &l.to, &l.at, &l.readAt, &body); err != nil {
			return nil, err
		}
		parseTaskLetter(&l, body)
		if l.typ != "" {
			ls = append(ls, l)
		}
	}
	return ls, rows.Err()
}

// TasksOf reads the tasks out of letters given oldest first; a letter from
// a seat's present thread counts as from the thread it succeeded (succ.Same),
// and the sender's word on a task (verdict, priority) may come from any
// thread that shares its line (mates; nil: the sender's own thread only).
func TasksOf(ls []taskLetter, now time.Time, succ Successors, mates LineMates) []Task {
	bySender := func(from string, t *Task) bool {
		return succ.Same(from, t.From) || mates.Share(succ.Of(from), succ.Of(t.From))
	}
	var tasks []Task
	at := map[string]int{}
	for _, l := range ls {
		if l.typ != "task" || l.spec == nil {
			continue
		}
		t := Task{ID: l.id, From: l.from, To: l.to, Summary: notice.Redact(l.summary), Spec: redactSpec(*l.spec),
			At: l.at, ReadAt: l.readAt, Priority: l.spec.Priority}
		if _, ok := priorityRank[t.Priority]; !ok {
			t.Priority = "normal"
		}
		if nb, err := time.Parse(time.RFC3339, l.spec.NeedBy); err == nil {
			t.NeedBy = &nb
		}
		at[l.id] = len(tasks)
		tasks = append(tasks, t)
	}
	for _, l := range ls {
		if l.executor != "" && l.taskID == "" {
			if i, ok := at[l.replyTo]; ok && succ.Same(l.from, tasks[i].To) && tasks[i].Delivery == "" && tasks[i].VerdictAt == nil {
				tasks[i].Executor = l.executor
			}
		}
		i, ok := at[l.taskID]
		if !ok || l.id == l.taskID {
			continue
		}
		t := &tasks[i]
		if l.executor != "" && succ.Same(l.from, t.To) && t.Delivery == "" && t.VerdictAt == nil {
			t.Executor = l.executor
		}
		if succ.Same(l.from, t.To) && l.typ == "status" && t.Delivery == "" && t.VerdictAt == nil && (t.StatusAt == nil || l.at.After(*t.StatusAt)) {
			at := l.at
			t.StatusAt = &at
		}
		if succ.Same(l.from, t.To) && l.typ == "deliver" && l.cost != "" && t.Cost == "" {
			t.Cost = notice.Redact(l.cost)
		}
		if succ.Same(l.from, t.To) && l.typ == "deliver" && l.unverified != "" && t.Unverified == "" {
			t.Unverified = notice.Redact(l.unverified)
		}
		switch {
		// Only a deliver letter delivers: a status or note of the receiver
		// naming the task (progress, the executor it handed it to) leaves it claimed.
		case succ.Same(l.from, t.To) && l.typ == "deliver" && t.Delivery == "" && t.VerdictAt == nil:
			t.Delivery, t.DeliveredAt = l.id, &l.at
		case bySender(l.from, t) && l.verdict == "cancelled" && t.Delivery == "" && t.VerdictAt == nil:
			if t.ReadAt != nil && t.ReadAt.Before(l.at) {
				t.CancelLate = true
				continue
			}
			t.Verdict, t.VerdictAt = "cancelled", &l.at
		case bySender(l.from, t) && l.verdict == "withdrawn" && t.Delivery == "" && t.VerdictAt == nil:
			t.Verdict, t.VerdictAt = "withdrawn", &l.at
		case bySender(l.from, t) && (l.verdict == "accepted" || l.verdict == "returned" && t.Delivery != "") && t.VerdictAt == nil:
			t.Verdict, t.VerdictAt = l.verdict, &l.at
		case bySender(l.from, t) && l.priority != "" && t.Delivery == "" && t.VerdictAt == nil && (t.ReadAt == nil || l.at.Before(*t.ReadAt)):
			if _, ok := priorityRank[l.priority]; ok {
				t.Priority = l.priority
			}
		}
	}
	queues := map[string][]int{}
	for i := range tasks {
		t := &tasks[i]
		end := now
		switch {
		case t.Verdict != "":
			t.State = t.Verdict
		case t.Delivery != "":
			t.State = "delivered"
		case t.ReadAt != nil:
			t.State = "claimed"
		case t.NeedBy != nil && now.After(*t.NeedBy):
			t.State = "expired"
		default:
			t.State = "queued"
			queues[t.To] = append(queues[t.To], i)
		}
		if t.DeliveredAt != nil {
			end = *t.DeliveredAt
		} else if t.VerdictAt != nil {
			end = *t.VerdictAt
		}
		t.WaitedSeconds = int64(end.Sub(t.At) / time.Second)
		if t.Executor == "" && writer.KindOf(t.To) == "thread" {
			t.Executor = t.To
		}
		t.Late = t.State == "queued" && now.Sub(t.At) > MailUnheardAfter
		t.Overdue = t.Open() && t.NeedBy != nil && now.After(*t.NeedBy)
	}
	for _, q := range queues {
		sort.SliceStable(q, func(a, b int) bool {
			x, y := tasks[q[a]], tasks[q[b]]
			if priorityRank[x.Priority] != priorityRank[y.Priority] {
				return priorityRank[x.Priority] < priorityRank[y.Priority]
			}
			return x.At.Before(y.At)
		})
		for n, i := range q {
			tasks[i].Position = n + 1
		}
	}
	return tasks
}

// redactSpec masks secrets in what the order says, as letters are on Ops.
func redactSpec(s TaskSpec) TaskSpec {
	s.Task, s.Acceptance, s.Budget = notice.Redact(s.Task), notice.Redact(s.Acceptance), notice.Redact(s.Budget)
	ctx := make([]string, len(s.Context))
	for i, c := range s.Context {
		ctx[i] = notice.Redact(c)
	}
	if len(ctx) > 0 {
		s.Context = ctx
	}
	return s
}

// OpenTasksExecutedBy is who handed out the tasks a thread is doing now: the
// distinct senders, sorted, of the open tasks (queued or claimed) of the last
// TaskWindow whose Executor is thread. The ledger lets an executor write its
// sender's line while the task is open, since a Codex run the work desk
// starts is a new thread no roster names (5-approvals/I11, LAW-5).
//
// It reads only the letters naming thread in their body, then the letters
// about the tasks those name, not the whole mailbox (some 7,700 letters a
// month): a ledger write calls it.
func OpenTasksExecutedBy(ctx context.Context, db eventlog.DB, thread string, now time.Time) ([]string, error) {
	if writer.KindOf(thread) != "thread" {
		return nil, eventlog.Invalid("%q is not a thread", thread)
	}
	since := now.Add(-TaskWindow)
	var ls []taskLetter
	err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		named, err := taskLettersContaining(ctx, tx, []string{thread}, since)
		if err != nil {
			return err
		}
		ids := map[string]bool{}
		for _, l := range named {
			switch {
			case l.typ == "task" && l.to == thread:
				ids[l.id] = true
			case l.executor == thread && l.taskID != "":
				ids[l.taskID] = true
			case l.executor == thread && l.replyTo != "":
				ids[l.replyTo] = true
			}
		}
		if len(ids) == 0 {
			return nil
		}
		keys := make([]string, 0, len(ids))
		for id := range ids {
			keys = append(keys, id)
		}
		sort.Strings(keys)
		ls, err = taskLettersContaining(ctx, tx, keys, since)
		return err
	})
	if err != nil {
		return nil, err
	}
	seen := map[string]bool{}
	var out []string
	for _, t := range TasksOf(ls, now, nil, nil) {
		if t.Open() && t.Executor == thread && !seen[t.From] {
			seen[t.From] = true
			out = append(out, t.From)
		}
	}
	sort.Strings(out)
	return out, nil
}

// taskLettersContaining reads, oldest first, the letters since then that may
// be or name a task and whose id, receiver or body holds one of words.
func taskLettersContaining(ctx context.Context, tx pgx.Tx, words []string, since time.Time) ([]taskLetter, error) {
	rows, err := tx.Query(ctx, `SELECT m.message_id, m.from_actor_id, m.to_actor_id, m.created_at, m.acked_at, b.body
	  FROM agentrt.message m JOIN agentrt.artifact_blob b ON b.artifact_id = m.body_artifact_id
	  WHERE m.created_at >= $1 AND m.message_kind IN ('handover', 'note')
	    AND (m.message_id = ANY($2) OR m.to_actor_id = ANY($2) OR EXISTS (SELECT 1 FROM unnest($2::text[]) w WHERE position(convert_to(w, 'UTF8') IN b.body) > 0))
	  ORDER BY m.created_at, m.message_id`, since, words)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var ls []taskLetter
	for rows.Next() {
		var l taskLetter
		var body []byte
		if err := rows.Scan(&l.id, &l.from, &l.to, &l.at, &l.readAt, &body); err != nil {
			return nil, err
		}
		parseTaskLetter(&l, body)
		if l.typ != "" {
			ls = append(ls, l)
		}
	}
	return ls, rows.Err()
}
