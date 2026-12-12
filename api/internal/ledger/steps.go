package ledger

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"
)

// pageSlowAfter is how long a page read may take before its steps are logged.
// The all-lines page took 2.5 to 4 s on PROD after its rows were kept between
// reads (5-approvals/I61, 2026-12-12); these lines say which step it is.
const pageSlowAfter = time.Second

// steps times one page read, step by step; nil times nothing.
type steps struct {
	start, last time.Time
	parts       []string
}

type stepsKey struct{}

func withSteps(ctx context.Context) (context.Context, *steps) {
	now := time.Now()
	s := &steps{start: now, last: now}
	return context.WithValue(ctx, stepsKey{}, s), s
}

// stepsOf is the timer of the page read ctx belongs to, or nil.
func stepsOf(ctx context.Context) *steps {
	s, _ := ctx.Value(stepsKey{}).(*steps)
	return s
}

// done ends the step named name.
func (s *steps) done(name string) {
	if s == nil {
		return
	}
	now := time.Now()
	s.parts = append(s.parts, fmt.Sprintf("%s=%dms", name, now.Sub(s.last).Milliseconds()))
	s.last = now
}

// log writes the steps of a read that took pageSlowAfter or more.
func (s *steps) log(page string) {
	if s == nil {
		return
	}
	if total := time.Since(s.start); total >= pageSlowAfter {
		slog.Info("ledger: slow page", "page", page, "ms", total.Milliseconds(), "steps", strings.Join(s.parts, " "))
	}
}
