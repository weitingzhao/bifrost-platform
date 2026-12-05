package headrelease

import (
	"context"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

// Shared lets the reads that come together share one reading of the release
// records and of each workload's tag, for TTL. The delivery page reads the
// unreleased list of eight repositories at once, and each read listed every
// release record and read the workloads' tags again; on PROD the runtime pool
// is four connections, so the eight queued behind each other and the last
// ones reached the route's 20-second bound (2026-12-05, PROD request log:
// 5.8 s to 20.0 s for one page, 0.1 to 1.7 s read alone). What the records
// say changes when a release completes; a view up to TTL behind is the same
// answer a reader gets a moment later. Errors are not kept. The zero value is
// not usable: set TTL.
type Shared struct {
	TTL time.Duration
	// Now is the clock; nil is time.Now.
	Now func() time.Time

	mu      sync.Mutex
	records sharedRead[[]releases.Record]
	tags    map[string]*sharedRead[string]
}

// sharedRead is one value read once for everyone who asks while it is being
// read, then kept until it is older than the TTL.
type sharedRead[T any] struct {
	at     time.Time
	val    T
	ok     bool
	flight chan struct{}
}

func (s *Shared) now() time.Time {
	if s.Now != nil {
		return s.Now()
	}
	return time.Now()
}

// Wrap is rec reading its records and tags through s; nil stays nil. The
// records it answers are shared: callers read them and never change them.
func (s *Shared) Wrap(rec *Recorded) *Recorded {
	if rec == nil || s == nil {
		return rec
	}
	out := *rec
	if rec.Records != nil {
		read := rec.Records
		out.Records = func(ctx context.Context) ([]releases.Record, error) {
			return share(ctx, s, &s.records, read)
		}
	}
	if rec.Tag != nil {
		tag := rec.Tag
		out.Tag = func(ctx context.Context, namespace, name string) (string, error) {
			s.mu.Lock()
			if s.tags == nil {
				s.tags = map[string]*sharedRead[string]{}
			}
			key := namespace + "/" + name
			r := s.tags[key]
			if r == nil {
				r = &sharedRead[string]{}
				s.tags[key] = r
			}
			s.mu.Unlock()
			return share(ctx, s, r, func(ctx context.Context) (string, error) { return tag(ctx, namespace, name) })
		}
	}
	return &out
}

// share answers r's value when it is fresh, waits for the read under way
// when there is one, else reads it with read and keeps it.
func share[T any](ctx context.Context, s *Shared, r *sharedRead[T], read func(context.Context) (T, error)) (T, error) {
	for {
		s.mu.Lock()
		if r.ok && s.now().Sub(r.at) < s.TTL {
			v := r.val
			s.mu.Unlock()
			return v, nil
		}
		if wait := r.flight; wait != nil {
			s.mu.Unlock()
			select {
			case <-wait:
				// The read under way ended: take its answer, or read again
				// when it failed (its error was its reader's context's).
				continue
			case <-ctx.Done():
				var zero T
				return zero, ctx.Err()
			}
		}
		done := make(chan struct{})
		r.flight = done
		s.mu.Unlock()

		v, err := read(ctx)

		s.mu.Lock()
		r.flight = nil
		if err == nil {
			r.val, r.at, r.ok = v, s.now(), true
		}
		s.mu.Unlock()
		close(done)
		return v, err
	}
}
