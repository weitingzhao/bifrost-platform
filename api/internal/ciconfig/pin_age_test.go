package ciconfig

import (
	"context"
	"errors"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// The pin ages of the CI page (TD-620): the same commit, a pin some days
// behind, one past StaleAfter, and what is said when a read fails.

const (
	pinA  = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	headB = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
)

var t0 = time.Date(2026, 11, 20, 12, 0, 0, 0, time.UTC)

func TestAgeOfSameCommitIsZero(t *testing.T) {
	t.Parallel()
	got := AgeOf("infra", pinA, pinA, t0, t0)
	if got.AgeSeconds == nil || *got.AgeSeconds != 0 || got.Stale || got.CommitsBehind == nil || *got.CommitsBehind != 0 {
		t.Fatalf("pin at main's head: %+v", got)
	}
}

func TestAgeOfBehindByDays(t *testing.T) {
	t.Parallel()
	got := AgeOf("infra", pinA, headB, t0, t0.Add(3*24*time.Hour))
	if got.AgeSeconds == nil || *got.AgeSeconds != 3*24*3600 || got.Stale {
		t.Fatalf("three days behind: %+v", got)
	}
}

func TestAgeOfStaleOverSevenDays(t *testing.T) {
	t.Parallel()
	if got := AgeOf("infra", pinA, headB, t0, t0.Add(StaleAfter)); got.Stale {
		t.Fatalf("exactly seven days is not stale yet: %+v", got)
	}
	if got := AgeOf("infra", pinA, headB, t0, t0.Add(StaleAfter+time.Minute)); !got.Stale {
		t.Fatalf("over seven days must be stale: %+v", got)
	}
}

func TestAgeOfUnreadTimeHasNoAge(t *testing.T) {
	t.Parallel()
	got := AgeOf("infra", pinA, headB, t0, time.Time{})
	if got.AgeSeconds != nil || got.Stale || got.HeadAt != nil {
		t.Fatalf("an unread time must leave the age absent: %+v", got)
	}
}

// fakeReader counts its reads, so the test sees what PinAges keeps.
type fakeReader struct {
	heads, times, behinds int
	head                  string
	headErr, timeErr      error
	behindErr             error
	at                    map[string]time.Time
}

func (f *fakeReader) reader() PinReader {
	return PinReader{
		Head: func(context.Context, string) (string, error) { f.heads++; return f.head, f.headErr },
		CommitTime: func(_ context.Context, _, c string) (time.Time, error) {
			f.times++
			if f.timeErr != nil {
				return time.Time{}, f.timeErr
			}
			return f.at[c], nil
		},
		Behind: func(context.Context, string, string, string, int) (int, bool, error) {
			f.behinds++
			return 42, true, f.behindErr
		},
	}
}

func TestPinAgesReadAndKeep(t *testing.T) {
	t.Parallel()
	f := &fakeReader{head: headB, at: map[string]time.Time{pinA: t0, headB: t0.Add(10 * 24 * time.Hour)}}
	var c PinAges
	pins := []unitplan.PlanPin{{Repo: "infra", Commit: pinA}}
	got := c.Read(context.Background(), f.reader(), t0, pins)
	if len(got) != 1 || !got[0].Stale || got[0].CommitsBehind == nil || *got[0].CommitsBehind != 42 || !got[0].BehindComplete || got[0].Error != "" {
		t.Fatalf("ten days behind: %+v", got)
	}
	// A second read within headKeep reads nothing again.
	c.Read(context.Background(), f.reader(), t0.Add(time.Minute), pins)
	if f.heads != 1 || f.times != 2 || f.behinds != 1 {
		t.Fatalf("reads after a second look: heads %d times %d behinds %d", f.heads, f.times, f.behinds)
	}
	// After headKeep main is read again; the same head reads nothing else.
	c.Read(context.Background(), f.reader(), t0.Add(headKeep+time.Second), pins)
	if f.heads != 2 || f.times != 2 || f.behinds != 1 {
		t.Fatalf("reads after headKeep: heads %d times %d behinds %d", f.heads, f.times, f.behinds)
	}
}

func TestPinAgesSaysWhatWasNotRead(t *testing.T) {
	t.Parallel()
	pins := []unitplan.PlanPin{{Repo: "infra", Commit: pinA}}
	var c PinAges
	got := c.Read(context.Background(), (&fakeReader{headErr: errors.New("down")}).reader(), t0, pins)
	if got[0].Error == "" || got[0].AgeSeconds != nil || got[0].Stale {
		t.Fatalf("unread head: %+v", got[0])
	}
	var c2 PinAges
	got = c2.Read(context.Background(), (&fakeReader{head: headB, timeErr: errors.New("gone")}).reader(), t0, pins)
	if got[0].Error == "" || got[0].AgeSeconds != nil || got[0].Head != headB {
		t.Fatalf("unread time: %+v", got[0])
	}
	var c3 PinAges
	f := &fakeReader{head: headB, behindErr: errors.New("slow"), at: map[string]time.Time{pinA: t0, headB: t0.Add(time.Hour)}}
	got = c3.Read(context.Background(), f.reader(), t0, pins)
	if got[0].BehindError == "" || got[0].CommitsBehind != nil || got[0].AgeSeconds == nil {
		t.Fatalf("uncounted commits: %+v", got[0])
	}
	var c4 PinAges
	got = c4.Read(context.Background(), PinReader{}, t0, pins)
	if got[0].Error == "" {
		t.Fatalf("no reader: %+v", got[0])
	}
}
