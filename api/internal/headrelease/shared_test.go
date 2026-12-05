package headrelease

import (
	"context"
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/releases"
)

// 2026-12-05, the Design line: the delivery page's eight unreleased reads at
// once took 5.8 s to 20.0 s on PROD, each listing every release record again
// through a four-connection pool. Reads that come together share one listing
// and one read of each tag; a failed read is not kept; past the TTL it is read
// again.
func TestSharedReadsTheRecordsOnceForReadsThatComeTogether(t *testing.T) {
	var lists, tags atomic.Int32
	release := make(chan struct{})
	rec := &Recorded{
		Records: func(context.Context) ([]releases.Record, error) {
			lists.Add(1)
			<-release
			return []releases.Record{{Run: "r1"}}, nil
		},
		Tag: func(_ context.Context, ns, name string) (string, error) {
			tags.Add(1)
			return ns + "/" + name + ":t", nil
		},
	}
	now := time.Date(2026, 12, 5, 14, 0, 0, 0, time.UTC)
	s := &Shared{TTL: 15 * time.Second, Now: func() time.Time { return now }}

	var wg sync.WaitGroup
	for i := 0; i < 8; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got, err := s.Wrap(rec).Records(context.Background())
			if err != nil || len(got) != 1 || got[0].Run != "r1" {
				t.Errorf("records: %v %v", got, err)
			}
		}()
	}
	// Let the eight start before the first listing answers.
	for lists.Load() == 0 {
		time.Sleep(time.Millisecond)
	}
	time.Sleep(20 * time.Millisecond)
	close(release)
	wg.Wait()
	if n := lists.Load(); n != 1 {
		t.Fatalf("eight reads together listed the records %d times, want 1", n)
	}
	for i := 0; i < 3; i++ {
		if tag, err := s.Wrap(rec).Tag(context.Background(), "research", "research-api"); err != nil || tag != "research/research-api:t" {
			t.Fatalf("tag: %q %v", tag, err)
		}
	}
	if n := tags.Load(); n != 1 {
		t.Fatalf("one workload's tag read %d times within the TTL, want 1", n)
	}

	now = now.Add(16 * time.Second)
	if _, err := s.Wrap(rec).Records(context.Background()); err != nil || lists.Load() != 2 {
		t.Fatalf("past the TTL the records are read again: %d lists, %v", lists.Load(), err)
	}
}

func TestSharedKeepsNoError(t *testing.T) {
	var calls atomic.Int32
	rec := &Recorded{Records: func(context.Context) ([]releases.Record, error) {
		if calls.Add(1) == 1 {
			return nil, errors.New("pool exhausted")
		}
		return []releases.Record{{Run: "r2"}}, nil
	}}
	s := &Shared{TTL: time.Minute}
	if _, err := s.Wrap(rec).Records(context.Background()); err == nil {
		t.Fatal("the first read's error must reach its reader")
	}
	if got, err := s.Wrap(rec).Records(context.Background()); err != nil || len(got) != 1 {
		t.Fatalf("a failed read is not kept: %v %v", got, err)
	}
	var nilShare *Shared
	if nilShare.Wrap(rec) != rec {
		t.Fatal("no Share: the records are read as they were")
	}
}
