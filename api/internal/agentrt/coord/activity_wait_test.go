package coord

import (
	"context"
	"testing"
	"time"
)

// 2026-12-09: a ledger read slow on a cold process held the team read past
// its caller's 10 seconds. It reads unread in time, and goes on behind.
func TestLinesOpenDoesNotWaitOutASlowLedger(t *testing.T) {
	old := linesOpenWait
	linesOpenWait = 20 * time.Millisecond
	defer func() { linesOpenWait = old }()
	release, ended := make(chan struct{}), make(chan error, 1)
	lines := LinesOpenOf(func() map[string][]string { return map[string][]string{"thread:a": {"line"}, "a": {"line"}} },
		func(ctx context.Context, _ []string) (map[string]LineOpen, error) {
			<-release
			ended <- ctx.Err()
			return nil, nil
		})
	ctx, cancel := context.WithCancel(context.Background())
	if _, read := lines(ctx, []string{"thread:a"}); read {
		t.Fatal("a ledger still being read answered read")
	}
	cancel()
	close(release)
	if err := <-ended; err != nil {
		t.Fatalf("the read was cancelled with its caller: %v", err)
	}
}
