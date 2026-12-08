package coord

import (
	"context"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// A line that hands its work to side sessions can find every one of them
// stopped, their queues empty, while its own ledger still has open items:
// nothing waits on anyone, so no task stalls and no ask goes overdue, and the
// work stops until someone looks (task m_01M93A5YYV9SMYG3032KS9NFWQ: 12-05
// 01:46 to 08:15 CT, six of 10-cockpit's seven side sessions stopped with
// empty queues and seven items of its G2 open; found when the Owner asked).
// The team watch says such a team idle to the thread that opened it, once per
// idle spell and at most once an hour.

// TeamIdleType is the registered event (bus/registry rocket.yaml).
const TeamIdleType = "seat.team.idle"

// TeamSidesWithin is how recently a side session must have beat to count as
// one of its opener's team: older ones were closed or archived.
const TeamSidesWithin = 24 * time.Hour

// teamIdleEvery is the least time between two words to the same opener.
const teamIdleEvery = time.Hour

// Side is a side session as the thread list knows it: the thread, the thread
// that opened it and its newest heartbeat.
type Side struct {
	Thread   string
	OpenedBy string
	LastBeat time.Time
}

// Sides is the side sessions heard since a time; read is false when the
// thread list could not be read: nothing is then judged.
type Sides func(ctx context.Context, since time.Time) (sides []Side, read bool)

// LineOpen is a line's ledger as the team watch needs it: how many items are
// open and the newest of them.
type LineOpen struct {
	Line   string `json:"line"`
	Open   int    `json:"open"`
	Newest string `json:"newest,omitempty"`
}

// LinesOpen is the open items of the lines each given thread sits (by the
// roster); a thread that sits no line, or whose lines have none open, is left
// out. read is false when the ledger could not be read.
type LinesOpen func(ctx context.Context, threads []string) (open map[string][]LineOpen, read bool)

// SideState is one side session of a team as the watch read it.
type SideState struct {
	Thread       string    `json:"thread"`
	LastBeat     time.Time `json:"last_beat"`
	QuietMinutes int64     `json:"quiet_minutes"`
	OpenTasks    int       `json:"open_tasks"`
	Idle         bool      `json:"idle"`
	// Reason is why the side stands as it does, one of the Side* reasons;
	// the page shows it as read, without judging it again.
	Reason string `json:"reason"`
	// WaitsOn is whom an open ask of the side's waits on (the oldest), with
	// SideWaitingLine or SideWaitingOwner.
	WaitsOn string `json:"waits_on,omitempty"`
}

// The reasons a side stands as it does, first match wins: a side with an open
// task has not read one (SideUnreadTask), or read them all and has been quiet
// TaskStallAfter (SideQuietOnTask: the stall watch's case, not the team's);
// a side that beat within TaskStallAfter is working; a quiet one with no task
// waits on an ask it sent (the Owner's answer or another thread's), or has
// nothing queued.
const (
	SideWorking      = "working"
	SideUnreadTask   = "unread_task"
	SideQuietOnTask  = "quiet_on_task"
	SideWaitingOwner = "waiting_owner"
	SideWaitingLine  = "waiting_line"
	SideQueueEmpty   = "queue_empty"
	// SideWaitingCI and SideWaitingWindow replace quiet_on_task and
	// queue_empty for a side whose CI run or landing is still going, or
	// that holds the release window (WithWaits).
	SideWaitingCI     = "waiting_ci"
	SideWaitingWindow = "waiting_window"
)

// Team is an opener's side sessions: Idle when every one of them has been
// quiet TaskStallAfter with no open task, IdleSince the newest beat among
// them. Lines and Open are the opener's ledger, filled by the watch.
type Team struct {
	Opener       string      `json:"opener"`
	Sides        []SideState `json:"sides"`
	Idle         bool        `json:"idle"`
	IdleSince    *time.Time  `json:"idle_since,omitempty"`
	QuietMinutes int64       `json:"quiet_minutes,omitempty"`
	Lines        []LineOpen  `json:"lines,omitempty"`
	OpenItems    int         `json:"open_items"`
	// Alert says the watch's word applies: idle, and the opener's lines have
	// open items.
	Alert bool `json:"alert"`
}

// TeamsOf groups the side sessions by their opener (each the thread that sits
// its seat now) and judges each team at now; tasks are the open tasks, whose
// takers' queues count against idleness.
func TeamsOf(sides []Side, tasks []Task, now time.Time, succ Successors) []Team {
	queued, unread := map[string]int{}, map[string]bool{}
	for _, t := range tasks {
		if t.Open() {
			queued[succ.Of(t.To)]++
			if t.ReadAt == nil {
				unread[succ.Of(t.To)] = true
			}
		}
	}
	by := map[string]*Team{}
	var order []string
	for _, s := range sides {
		if s.Thread == "" || s.OpenedBy == "" {
			continue
		}
		opener, thread := succ.Of(threadName(s.OpenedBy)), succ.Of(threadName(s.Thread))
		if opener == thread {
			continue
		}
		tm, ok := by[opener]
		if !ok {
			tm = &Team{Opener: opener, Idle: true}
			by[opener] = tm
			order = append(order, opener)
		}
		quiet := now.Sub(s.LastBeat)
		st := SideState{Thread: thread, LastBeat: s.LastBeat.UTC(), QuietMinutes: int64(quiet / time.Minute), OpenTasks: queued[thread]}
		st.Idle = quiet > TaskStallAfter && st.OpenTasks == 0
		switch {
		case unread[thread]:
			st.Reason = SideUnreadTask
		case st.OpenTasks > 0 && quiet > TaskStallAfter:
			st.Reason = SideQuietOnTask
		case quiet <= TaskStallAfter:
			st.Reason = SideWorking
		default:
			st.Reason = SideQueueEmpty
		}
		if !st.Idle {
			tm.Idle = false
		}
		if tm.IdleSince == nil || s.LastBeat.After(*tm.IdleSince) {
			at := s.LastBeat.UTC()
			tm.IdleSince = &at
		}
		tm.Sides = append(tm.Sides, st)
	}
	sort.Strings(order)
	out := make([]Team, 0, len(order))
	for _, o := range order {
		tm := *by[o]
		sort.Slice(tm.Sides, func(i, j int) bool { return tm.Sides[i].Thread < tm.Sides[j].Thread })
		if tm.Idle && tm.IdleSince != nil {
			tm.QuietMinutes = int64(now.Sub(*tm.IdleSince) / time.Minute)
		} else {
			tm.IdleSince = nil
		}
		out = append(out, tm)
	}
	return out
}

// WithAsks names, for each side with nothing queued, the open ask it waits on
// (the oldest; asks as openAsks reads them): the Owner's answer or another
// thread's.
func WithAsks(teams []Team, asks []OpenAsk, succ Successors) {
	waits := map[string]string{}
	for _, a := range asks {
		from := succ.Of(a.From)
		if _, had := waits[from]; !had {
			waits[from] = succ.Of(a.To)
		}
	}
	for i := range teams {
		for j := range teams[i].Sides {
			s := &teams[i].Sides[j]
			to, ok := waits[s.Thread]
			if !ok || s.Reason != SideQueueEmpty {
				continue
			}
			s.WaitsOn = to
			s.Reason = SideWaitingLine
			if to == "owner" {
				s.Reason = SideWaitingOwner
			}
		}
	}
}

// WithLines fills each team's opener's ledger and its Alert.
func WithLines(teams []Team, open map[string][]LineOpen) {
	for i := range teams {
		teams[i].Lines = open[teams[i].Opener]
		teams[i].OpenItems = 0
		for _, l := range teams[i].Lines {
			teams[i].OpenItems += l.Open
		}
		teams[i].Alert = teams[i].Idle && teams[i].OpenItems > 0
	}
}

// WithSigns moves each side's LastBeat to its newest sign from activity
// (asked for the threads that sit the sides' seats now) when that is newer.
// With no activity, or none read, the beats stay as Sides gave them.
func WithSigns(ctx context.Context, ss []Side, activity Activity, succ Successors) {
	if activity == nil || len(ss) == 0 {
		return
	}
	threads := make([]string, 0, len(ss))
	for _, s := range ss {
		threads = append(threads, succ.Of(threadName(s.Thread)))
	}
	last, read := activity(ctx, threads)
	if !read {
		return
	}
	for i := range ss {
		if at, ok := last[succ.Of(threadName(ss[i].Thread))]; ok && at.After(ss[i].LastBeat) {
			ss[i].LastBeat = at
		}
	}
}

// threadName is a thread as the mailbox names it: the heartbeats give the
// sidebar thread bare (local_…).
func threadName(s string) string {
	if strings.Contains(s, ":") {
		return s
	}
	return "thread:" + s
}

// ReadTeams is the teams of the side sessions heard within TeamSidesWithin,
// with their openers' ledgers; read is false when the side sessions could not
// be read. A team whose ledger could not be read has no Alert. Each side's
// LastBeat is its newest sign of life from activity (a heartbeat of any of
// its sessions, a letter read or sent, a commit) when that is newer: the
// beat Sides gives is the one of the session that named its opener, hours
// old for a thread that moved on to a later session (2026-12-05: every side
// of two teams read quiet 9 to 15 hours while they worked).
func ReadTeams(ctx context.Context, db eventlog.DB, sides Sides, activity Activity, commits SessionCommits, lines LinesOpen, succ Successors, mates LineMates, now time.Time) ([]Team, bool, error) {
	if sides == nil {
		return nil, false, nil
	}
	ss, read := sides(ctx, now.Add(-TeamSidesWithin))
	if !read {
		return nil, false, nil
	}
	WithSigns(ctx, ss, activity, succ)
	var tasks []Task
	var asks []OpenAsk
	var waits Waits
	if err := eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		ls, err := readTaskLetters(ctx, tx, nil, now.Add(-TaskWindow))
		if err != nil {
			return err
		}
		tasks = TasksOf(ls, now, succ, mates)
		if asks, err = openAsks(ctx, tx, now.Add(-askLookBack)); err != nil {
			return err
		}
		waits, err = readWaits(ctx, tx, commits, now)
		return err
	}); err != nil {
		return nil, true, err
	}
	teams := TeamsOf(ss, tasks, now, succ)
	WithAsks(teams, asks, succ)
	WithWaits(teams, waits, succ)
	var idle []string
	for _, t := range teams {
		if t.Idle {
			idle = append(idle, t.Opener)
		}
	}
	if len(idle) > 0 && lines != nil {
		if open, ok := lines(ctx, idle); ok {
			WithLines(teams, open)
		}
	}
	return teams, true, nil
}

// TeamIdleBody is the event body: its subject is the opener, whom the
// subscription table wakes.
func TeamIdleBody(t Team) map[string]any {
	var quiet []string
	for _, s := range t.Sides {
		quiet = append(quiet, s.Thread)
	}
	var lines []string
	for _, l := range t.Lines {
		lines = append(lines, l.Line+"="+strconv.Itoa(l.Open))
	}
	b := map[string]any{"opener": t.Opener, "sides": strconv.Itoa(len(t.Sides)), "side_threads": strings.Join(quiet, ","),
		"quiet_minutes": strconv.FormatInt(t.QuietMinutes, 10), "open_items": strconv.Itoa(t.OpenItems), "lines": strings.Join(lines, ","),
		"subject": t.Opener, "ref": "/api/v1/agentrt/team-idle", "change": "idle"}
	if t.IdleSince != nil {
		b["idle_since"] = t.IdleSince.UTC().Format(time.RFC3339)
	}
	return b
}

// FlagIdleTeams writes seat.team.idle for each team that reads Alert, once per
// idle spell (the newest beat among its sides) and at most once an hour per
// opener, as the controller; it returns how many it wrote.
func FlagIdleTeams(ctx context.Context, db eventlog.DB, sides Sides, activity Activity, commits SessionCommits, lines LinesOpen, succ Successors, mates LineMates, now time.Time) (int, error) {
	teams, read, err := ReadTeams(ctx, db, sides, activity, commits, lines, succ, mates, now)
	if err != nil || !read {
		return 0, err
	}
	n := 0
	err = eventlog.InTx(ctx, db, func(tx pgx.Tx) error {
		n = 0
		for _, t := range teams {
			if !t.Alert {
				continue
			}
			stream := "teamidle:" + t.Opener
			if err := eventlog.LockStream(ctx, tx, stream); err != nil {
				return err
			}
			body := TeamIdleBody(t)
			last, said, err := eventlog.Last(ctx, tx, stream)
			if err != nil {
				return err
			}
			if said && (now.Sub(last.At) < teamIdleEvery || last.Body["idle_since"] == body["idle_since"]) {
				continue
			}
			if _, err := eventlog.Append(ctx, tx, eventlog.Event{Stream: stream, Type: TeamIdleType, Actor: StatusBoard, Body: body}); err != nil {
				return err
			}
			n++
		}
		return nil
	})
	return n, err
}

// StartTeamWatch reads the teams, and the threads whose letters wait unheard
// (FlagUnheardMail), every taskStallEvery until ctx ends (the workers: one
// writer of the ledger's teamidle and mailunheard streams); succ gives the
// seats' successions as they stand (nil: none; a nil answer: not read yet,
// the tick waits); ended the threads that sit only ended seats (nil: none).
func StartTeamWatch(ctx context.Context, db func() eventlog.DB, sides Sides, activity Activity, commits SessionCommits, lines LinesOpen, succ func() Successors, mates func() LineMates, ended func() map[string]bool) {
	if sides == nil || lines == nil {
		return
	}
	safego.Go("bus-team-idle-watch", func() {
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
			s, ok := successorsNow(succ)
			if !ok {
				continue
			}
			if n, err := FlagIdleTeams(ctx, d, sides, activity, commits, lines, s, matesNow(mates), time.Now()); err != nil {
				slog.Warn("bus team idle watch: not read", "error", err)
			} else if n > 0 {
				slog.Info("bus team idle watch: teams said idle", "count", n)
			}
			var gone map[string]bool
			if ended != nil {
				gone = ended()
			}
			flagUnheardMail(ctx, d, sides, activity, s, gone)
		}
	})
}
