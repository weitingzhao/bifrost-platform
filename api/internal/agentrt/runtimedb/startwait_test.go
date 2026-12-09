package runtimedb

import (
	"context"
	"sync/atomic"
	"testing"
	"time"
)

// m_01M9E31PNSN0BKAVDQMTRH6DJ7 (2026-12-09): each release answered the waiting
// seats' inbox reads 503 until the new pod's database was connected.
func TestAwaitHoldsARequestUntilReady(t *testing.T) {
	var up atomic.Bool
	time.AfterFunc(100*time.Millisecond, func() { up.Store(true) })
	if !await(context.Background(), time.Now().Add(5*time.Second), up.Load) {
		t.Fatal("not ready, though it became ready while waiting")
	}
}

func TestAwaitDoesNotHoldARunningProcess(t *testing.T) {
	never := func() bool { return false }
	at := time.Now()
	if await(context.Background(), at.Add(-time.Second), never) || time.Since(at) > time.Second {
		t.Fatal("past the start it must answer at once")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if await(ctx, at.Add(time.Minute), never) || time.Since(at) > 5*time.Second {
		t.Fatal("a caller that left must not be held")
	}
}
