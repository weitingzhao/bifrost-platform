package coord

import (
	"context"
	"strings"
	"time"
)

// ActivityOf joins a thread's signs of life into its newest one (Activity):
// its mailbox (a letter acknowledged or sent, by thread), its heartbeats and
// its commits (each by session, the thread without its thread: prefix). Any
// source may be nil or fail; read is false only when none was read.
func ActivityOf(
	mail func(ctx context.Context, threads []string) (map[string]time.Time, error),
	beats func(ctx context.Context) (map[string]time.Time, error),
	commits func(ctx context.Context) (map[string]time.Time, bool),
) Activity {
	return func(ctx context.Context, threads []string) (map[string]time.Time, bool) {
		last := map[string]time.Time{}
		newer := func(th string, at time.Time) {
			if at.After(last[th]) {
				last[th] = at
			}
		}
		want := map[string]string{} // session to thread
		for _, th := range threads {
			want[strings.TrimPrefix(th, "thread:")] = th
		}
		bySession := func(m map[string]time.Time) {
			for session, at := range m {
				if th, ok := want[session]; ok {
					newer(th, at)
				}
			}
		}
		read := false
		if mail != nil {
			if m, err := mail(ctx, threads); err == nil {
				read = true
				for th, at := range m {
					newer(th, at)
				}
			}
		}
		if beats != nil {
			if m, err := beats(ctx); err == nil {
				read = true
				bySession(m)
			}
		}
		if commits != nil {
			if m, ok := commits(ctx); ok {
				read = true
				bySession(m)
			}
		}
		return last, read
	}
}

// LinesOpenOf is LinesOpen from the roster's seats each thread sits now
// (seats) and the lines' open items, read once for all of them (open: a
// line with none open is left out).
func LinesOpenOf(seats func() map[string][]string, open func(ctx context.Context, lines []string) (map[string]LineOpen, error)) LinesOpen {
	return func(ctx context.Context, threads []string) (map[string][]LineOpen, bool) {
		if seats == nil || open == nil {
			return nil, false
		}
		by := seats()
		var lines []string
		for _, th := range threads {
			lines = append(lines, by[th]...)
		}
		out := map[string][]LineOpen{}
		if len(lines) == 0 {
			return out, true
		}
		got, err := open(ctx, lines)
		if err != nil {
			return nil, false
		}
		for _, th := range threads {
			for _, l := range by[th] {
				if lo, ok := got[l]; ok && lo.Open > 0 {
					out[th] = append(out[th], lo)
				}
			}
		}
		return out, true
	}
}
