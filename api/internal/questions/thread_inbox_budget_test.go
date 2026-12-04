package questions

import (
	"context"
	"fmt"
	"path/filepath"
	"sync/atomic"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/safego"
)

// Sweep must run after one delivery round's budget, not after the whole
// backlog: the question expires while some of the 160 answered questions are
// still undelivered. The verdict counts deliveries instead of reading a wall
// clock (事故 2026-12-04: a 13 s deadline, 3 s over the 10 s round budget,
// took 19.6 s under CI load and the daily unit run reported a main regression).
func TestThreadInboxBacklogMustNotStarveSweep(t *testing.T) {
	t.Parallel()
	svc := New(filepath.Join(t.TempDir(), "questions"), nil)
	now := time.Now().UTC()
	var due atomic.Bool
	var sent atomic.Int64
	const backlog = 160
	svc.SetClock(func() time.Time {
		if due.Load() {
			return now.Add(2 * time.Hour)
		}
		return now
	})
	id := "q_aaaaaaaaaaaaaaaa"
	if err := svc.store.update(func(doc *document) error {
		doc.Questions = []Question{{ID: id, Number: 1, Status: StatusOpen, CreatedAt: now, ExpiresAt: now.Add(time.Hour)}}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if err := svc.store.update(func(doc *document) error {
		for i := 0; i < backlog; i++ {
			doc.Questions = append(doc.Questions, Question{ID: fmt.Sprintf("q_%016x", i), Status: StatusAnswered, RequesterThread: "local_test", Answer: &Answer{By: "owner", At: now}})
		}
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	svc.SetThreadInbox(func(ctx context.Context, _, _, _ string) error {
		due.Store(true) // becomes due after the loop's initial Sweep
		sent.Add(1)
		timer := time.NewTimer(100 * time.Millisecond)
		defer timer.Stop()
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-timer.C:
			return nil
		}
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	safego.Go("test-question-inbox-budget", func() { defer close(done); svc.RunSweep(ctx, time.Millisecond) })
	t.Cleanup(func() { cancel(); <-done })
	// Only a hang guard: a starved Sweep shows as sent == backlog long before.
	until := time.Now().Add(2 * time.Minute)
	for {
		saved, found, err := svc.Lookup(id)
		if err != nil || !found {
			t.Fatal("lost question")
		}
		if saved.Status == StatusExpired {
			if n := sent.Load(); n >= backlog {
				t.Fatalf("Sweep expired the question only after all %d deliveries", n)
			}
			break
		}
		if time.Now().After(until) {
			t.Fatalf("question never expired; %d of %d delivered", sent.Load(), backlog)
		}
		time.Sleep(10 * time.Millisecond)
	}
}
