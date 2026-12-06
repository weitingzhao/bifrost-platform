package ledger

import (
	"context"
	"sync"
)

// pageMemoKey holds, per page read, values its evidence reads once for the
// whole page: one read of every audit conclusion instead of one per item.
// PROD 2026-12-06: the per-item read scanned every verify artifact's body
// for each item, and GET /ledger/lines rose from 3 s to past 10 s as the
// audit's conclusions grew.
type pageMemoKey struct{}

type pageMemo struct {
	mu sync.Mutex
	m  map[string]*memoEntry
}

type memoEntry struct {
	once sync.Once
	v    any
	err  error
}

// withPageMemo starts a page's memo; a context that has one keeps it.
func withPageMemo(ctx context.Context) context.Context {
	if _, ok := ctx.Value(pageMemoKey{}).(*pageMemo); ok {
		return ctx
	}
	return context.WithValue(ctx, pageMemoKey{}, &pageMemo{m: map[string]*memoEntry{}})
}

// PageMemo answers fill's value under key once per page read: the first
// caller fills it, every other caller of the same page (the lines' pages
// computed side by side included) waits for and reads that one value. ok is
// false when ctx is not a page read's; fill is then not called, and the
// caller reads its own way.
func PageMemo(ctx context.Context, key string, fill func() (any, error)) (v any, ok bool, err error) {
	pm, ok := ctx.Value(pageMemoKey{}).(*pageMemo)
	if !ok {
		return nil, false, nil
	}
	pm.mu.Lock()
	e, seen := pm.m[key]
	if !seen {
		e = &memoEntry{}
		pm.m[key] = e
	}
	pm.mu.Unlock()
	e.once.Do(func() { e.v, e.err = fill() })
	return e.v, true, e.err
}

// InPage says whether ctx is a page read's (PageMemo answers there).
func InPage(ctx context.Context) bool {
	_, ok := ctx.Value(pageMemoKey{}).(*pageMemo)
	return ok
}
