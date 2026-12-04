package evalreadings

import (
	"context"
	"log/slog"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// ledgerMemo keeps the ledger reads of one readout, or of every day of one
// series, so each event type is read once and the readings filter it in
// memory. One readout used to read approval_seen four times from the start
// and prod_release_judged twice to the open end; a 14-day series read all
// of that once per day and did not answer within its 30 s.
//
// span widens each read: the first read of a type covers at least span,
// so the other days of a series find their rows already read. Only closed
// windows are read, so rows read by one day's transaction serve another.
type ledgerMemo struct {
	span   Window
	mu     sync.Mutex
	of     map[string]*memoSlot
	latest map[[2]string]*memoSlot
	plan   planSlot
	trans  transcriptSlot
}

// transcriptSlot is the transcript-to-thread map read once.
type transcriptSlot struct {
	mu      sync.Mutex
	ok      bool
	threads map[string]string
}

// planSlot is the plan tree read once, up to its to: the steps created
// before it and their state changes before it.
type planSlot struct {
	mu    sync.Mutex
	ok    bool
	to    time.Time
	steps []planStep
}

// memoSlot is one type's read: rows of [from, to) for ofType; for
// latestByKey, the latest row per key among those written at or after from.
type memoSlot struct {
	mu       sync.Mutex
	ok       bool
	from, to time.Time
	rows     []eventlog.Row
}

// memoSpan is how far past a window's end the first read of a type goes:
// readings read facts posted after the window (refusals, cards, owner_said)
// up to two days later.
const memoSpan = 7 * 24 * time.Hour

func newLedgerMemo(w Window) *ledgerMemo {
	return &ledgerMemo{span: Window{From: w.From, To: w.To.Add(memoSpan)},
		of: map[string]*memoSlot{}, latest: map[[2]string]*memoSlot{}}
}

type memoKey struct{}

// withLedgerMemo makes the ledger readings under ctx share m.
func withLedgerMemo(ctx context.Context, m *ledgerMemo) context.Context {
	return context.WithValue(ctx, memoKey{}, m)
}

// memoOf is ctx's shared memo, or a new one over w.
func memoOf(ctx context.Context, w Window) *ledgerMemo {
	if m, ok := ctx.Value(memoKey{}).(*ledgerMemo); ok && m != nil {
		return m
	}
	return newLedgerMemo(w)
}

func (m *ledgerMemo) slot(typ, key string, latest bool) *memoSlot {
	m.mu.Lock()
	defer m.mu.Unlock()
	if latest {
		k := [2]string{typ, key}
		if m.latest[k] == nil {
			m.latest[k] = &memoSlot{}
		}
		return m.latest[k]
	}
	if m.of[typ] == nil {
		m.of[typ] = &memoSlot{}
	}
	return m.of[typ]
}

func minTime(a, b time.Time) time.Time {
	if b.Before(a) {
		return b
	}
	return a
}

func maxTime(a, b time.Time) time.Time {
	if b.After(a) {
		return b
	}
	return a
}

// ofType answers OfType(typ, from, to) from the memo, reading the ledger
// through read only when the kept range does not cover [from, to).
func (m *ledgerMemo) ofType(read func(typ string, from, to time.Time) ([]eventlog.Row, error)) func(string, time.Time, time.Time) ([]eventlog.Row, error) {
	return func(typ string, from, to time.Time) ([]eventlog.Row, error) {
		s := m.slot(typ, "", false)
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.ok || from.Before(s.from) || to.After(s.to) {
			qf, qt := minTime(from, m.span.From), maxTime(to, m.span.To)
			if s.ok {
				qf, qt = minTime(qf, s.from), maxTime(qt, s.to)
			}
			start := time.Now()
			rows, err := read(typ, qf, qt)
			slowRead(typ, "", qf, qt, len(rows), start, err)
			if err != nil {
				return nil, err
			}
			s.ok, s.from, s.to, s.rows = true, qf, qt, rows
		}
		out := make([]eventlog.Row, 0, len(s.rows))
		for _, r := range s.rows {
			if !r.At.Before(from) && r.At.Before(to) {
				out = append(out, r)
			}
		}
		return out, nil
	}
}

// latestByKey answers LatestByKey(typ, key, since) from the memo. The
// latest row per key among rows at or after an earlier time, kept only when
// it is at or after since, is the latest among rows at or after since.
func (m *ledgerMemo) latestByKey(read func(typ, key string, since time.Time) ([]eventlog.Row, error)) func(string, string, time.Time) ([]eventlog.Row, error) {
	return func(typ, key string, since time.Time) ([]eventlog.Row, error) {
		s := m.slot(typ, key, true)
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.ok || since.Before(s.from) {
			q := minTime(since, m.span.From)
			start := time.Now()
			rows, err := read(typ, key, q)
			slowRead(typ, key, q, time.Time{}, len(rows), start, err)
			if err != nil {
				return nil, err
			}
			s.ok, s.from, s.rows = true, q, rows
		}
		if !since.After(s.from) {
			return append([]eventlog.Row(nil), s.rows...), nil
		}
		out := make([]eventlog.Row, 0, len(s.rows))
		for _, r := range s.rows {
			if !r.At.Before(since) {
				out = append(out, r)
			}
		}
		return out, nil
	}
}

// planSteps answers readPlan(to) from the memo. The plan tree used to be
// read whole once per day of a series; a 14-day series on STG ran out of
// time on it. The first read goes to the span's end and each day keeps the
// steps created before its to and the changes before its to, which is what
// a read up to that to returns.
func (m *ledgerMemo) planSteps(read func(to time.Time) ([]planStep, error)) func(time.Time) ([]planStep, error) {
	return func(to time.Time) ([]planStep, error) {
		s := &m.plan
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.ok || to.After(s.to) {
			q := maxTime(to, m.span.To)
			start := time.Now()
			steps, err := read(q)
			slowRead("plan", "", time.Time{}, q, len(steps), start, err)
			if err != nil {
				return nil, err
			}
			s.ok, s.to, s.steps = true, q, steps
		}
		return stepsBefore(s.steps, to), nil
	}
}

// transcripts answers TranscriptThreads from the memo: it reads every
// owner_said fact that names a transcript, and a series read it once per
// day; a 14-day series on STG ran out of time on it. A failed read is not
// kept, so the next caller reads again.
func (m *ledgerMemo) transcripts(read func() (map[string]string, error)) func() (map[string]string, error) {
	return func() (map[string]string, error) {
		s := &m.trans
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.ok {
			start := time.Now()
			threads, err := read()
			slowRead("owner_said", "transcript", time.Time{}, time.Time{}, len(threads), start, err)
			if err != nil {
				return nil, err
			}
			s.ok, s.threads = true, threads
		}
		return s.threads, nil
	}
}

// stepsBefore is steps as a read up to to returns them: created before to,
// with only their changes before to.
func stepsBefore(steps []planStep, to time.Time) []planStep {
	out := make([]planStep, 0, len(steps))
	for _, st := range steps {
		if !st.Created.Before(to) {
			continue
		}
		c := st
		c.Changes = nil
		for _, ch := range st.Changes {
			if ch.At.Before(to) {
				c.Changes = append(c.Changes, ch)
			}
		}
		out = append(out, c)
	}
	return out
}

// slowReadAfter is how long a ledger read may take before it is logged.
const slowReadAfter = 2 * time.Second

// slowRead logs a ledger read that took longer than slowReadAfter, with its
// type and range, so a readout that runs out of time names the read.
func slowRead(typ, key string, from, to time.Time, rows int, start time.Time, err error) {
	if d := time.Since(start); d > slowReadAfter {
		slog.Warn("evalreadings: slow ledger read", "type", typ, "key", key, "from", from, "to", to, "rows", rows, "seconds", d.Seconds(), "err", err)
	}
}
