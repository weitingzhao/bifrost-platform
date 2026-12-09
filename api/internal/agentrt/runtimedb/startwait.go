package runtimedb

import (
	"context"
	"time"
)

// startWait is how long after the process started a request may wait for what
// opens in the background (the database, the bus gate).
const startWait = 10 * time.Second

var (
	processStart = time.Now()
	startPoll    = 50 * time.Millisecond
)

// AwaitStart holds a request of a process that just started until ready, and
// says whether it is. A new pod serves before its database is connected, and
// every seat waiting on its inbox asks again at that moment: answered 503,
// each release read as 20 to 30 server errors (2026-12-09). Past startWait of
// the process's life it does not wait, so a database that stays away answers
// at once.
func AwaitStart(ctx context.Context, ready func() bool) bool {
	return await(ctx, processStart.Add(startWait), ready)
}

func await(ctx context.Context, until time.Time, ready func() bool) bool {
	for !ready() {
		if !time.Now().Before(until) {
			return false
		}
		select {
		case <-ctx.Done():
			return false
		case <-time.After(startPoll):
		}
	}
	return true
}

// AwaitStart is the package's AwaitStart for this database.
func (l *Late) AwaitStart(ctx context.Context) bool { return AwaitStart(ctx, l.Ready) }
