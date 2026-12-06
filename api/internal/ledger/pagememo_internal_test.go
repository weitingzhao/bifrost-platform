package ledger

import (
	"context"
	"sync"
	"sync/atomic"
	"testing"
)

// Origin: PROD 2026-12-06, GET /ledger/lines past 10 s from one audit read
// per item. A page read fills each memo key once, however many items (and
// lines computed side by side) ask; outside a page nothing is memoised.
func TestPageMemoFillsOncePerPage(t *testing.T) {
	var fills atomic.Int32
	fill := func() (any, error) { fills.Add(1); return 7, nil }

	if _, ok, _ := PageMemo(context.Background(), "k", fill); ok || fills.Load() != 0 || InPage(context.Background()) {
		t.Fatal("outside a page PageMemo answered or filled")
	}
	ctx := withPageMemo(context.Background())
	if !InPage(ctx) || withPageMemo(ctx) != ctx {
		t.Fatal("a page's context is not kept")
	}
	var wg sync.WaitGroup
	for i := 0; i < 50; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if v, ok, err := PageMemo(ctx, "k", fill); !ok || err != nil || v.(int) != 7 {
				t.Errorf("PageMemo %v %v %v", v, ok, err)
			}
		}()
	}
	wg.Wait()
	if fills.Load() != 1 {
		t.Fatalf("filled %d times in one page", fills.Load())
	}
	// Positive control: another key, and another page, fill again.
	PageMemo(ctx, "other", fill)
	PageMemo(withPageMemo(context.Background()), "k", fill)
	if fills.Load() != 3 {
		t.Fatalf("filled %d times, want 3", fills.Load())
	}
}
