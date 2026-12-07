package ciconfig

import (
	"context"
	"sync"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/unitplan"
)

// How far each repository a project pins (bifrost.units.yaml pins) lags
// behind that repository's main, for the CI page (TD-620: platform CI reads
// infra at a pin moved by hand, and nobody saw it fall 500 commits behind).
// Answer.PinAges carries one PinAge a pin; it is a reading and gates nothing.
//
// Age is main head's commit time minus the pinned commit's commit time; the
// pin is Stale when that is more than StaleAfter. A value that was not read
// is absent, and Error or BehindError says what was not read and why.

// StaleAfter is how far a pin may trail main's head before the page warns.
const StaleAfter = 7 * 24 * time.Hour

// behindPages bounds the commit count: 50 commits a page, so a pin more than
// 200 commits behind is counted as "at least" (BehindComplete false).
const behindPages = 4

// headKeep is how long a repository's main head is kept before it is read
// again: the page asks every minute; main moving is what makes the age move.
const headKeep = 2 * time.Minute

// keptMax bounds each of the kept maps; past it the map starts over.
const keptMax = 256

// PinAge is one pin's lag behind its repository's main.
type PinAge struct {
	Repo     string     `json:"repo"`
	Pinned   string     `json:"pinned"`
	PinnedAt *time.Time `json:"pinned_at,omitempty"`
	Head     string     `json:"head,omitempty"`
	HeadAt   *time.Time `json:"head_at,omitempty"`
	// AgeSeconds is HeadAt - PinnedAt; 0 when the pin is main's head.
	AgeSeconds *int64 `json:"age_seconds,omitempty"`
	Stale      bool   `json:"stale"`
	// CommitsBehind is how many commits main has that the pin lacks;
	// BehindComplete false means the count stopped at the pages read and is a
	// lower bound.
	CommitsBehind  *int   `json:"commits_behind,omitempty"`
	BehindComplete bool   `json:"behind_complete,omitempty"`
	BehindError    string `json:"behind_error,omitempty"`
	// Error says which of the times was not read; the age is then absent.
	Error string `json:"error,omitempty"`
}

// PinReader is what PinAges reads: main's head of a repository, a commit's
// commit time, and the commits head has that pinned lacks (at most maxPages
// pages; complete false when there were more).
type PinReader struct {
	Head       func(ctx context.Context, repo string) (string, error)
	CommitTime func(ctx context.Context, repo, commit string) (time.Time, error)
	Behind     func(ctx context.Context, repo, head, pinned string, maxPages int) (n int, complete bool, err error)
}

// AgeOf is the age of a pin from what was read: pure, the computation the
// tests pin down. A zero time is a time that was not read.
func AgeOf(repo, pinned, head string, pinnedAt, headAt time.Time) PinAge {
	out := PinAge{Repo: repo, Pinned: pinned, Head: head}
	if !pinnedAt.IsZero() {
		at := pinnedAt.UTC()
		out.PinnedAt = &at
	}
	if !headAt.IsZero() {
		at := headAt.UTC()
		out.HeadAt = &at
	}
	if head != "" && head == pinned {
		zero, none := int64(0), 0
		out.AgeSeconds, out.CommitsBehind, out.BehindComplete = &zero, &none, true
		return out
	}
	if out.PinnedAt == nil || out.HeadAt == nil {
		return out
	}
	age := headAt.Sub(pinnedAt)
	secs := int64(age / time.Second)
	out.AgeSeconds = &secs
	out.Stale = age > StaleAfter
	return out
}

// PinAges keeps what it read: commit times and commit counts never change
// for the same commits, so each is read once; main's head is read again
// after headKeep. A page refreshed every minute thus reads Gitea only when a
// pinned repository's main has moved. The zero value is ready.
type PinAges struct {
	mu     sync.Mutex
	heads  map[string]keptHead
	times  map[string]time.Time
	behind map[string]keptBehind
}

type keptHead struct {
	commit string
	at     time.Time
}

type keptBehind struct {
	n        int
	complete bool
}

// Read is one PinAge a pin, in the pins' order. It never fails as a whole:
// what was not read is said in the pin's own fields.
func (c *PinAges) Read(ctx context.Context, r PinReader, now time.Time, pins []unitplan.PlanPin) []PinAge {
	out := make([]PinAge, 0, len(pins))
	for _, p := range pins {
		out = append(out, c.one(ctx, r, now, p))
	}
	return out
}

func (c *PinAges) one(ctx context.Context, r PinReader, now time.Time, p unitplan.PlanPin) PinAge {
	head, err := c.head(ctx, r, now, p.Repo)
	if err != nil {
		return PinAge{Repo: p.Repo, Pinned: p.Commit, Error: "main of " + p.Repo + " was not read: " + err.Error()}
	}
	if head == p.Commit {
		at, _ := c.commitTime(ctx, r, p.Repo, head)
		return AgeOf(p.Repo, p.Commit, head, at, at)
	}
	pinnedAt, err := c.commitTime(ctx, r, p.Repo, p.Commit)
	if err != nil {
		out := AgeOf(p.Repo, p.Commit, head, time.Time{}, time.Time{})
		out.Error = "the pinned commit's time was not read: " + err.Error()
		return out
	}
	headAt, err := c.commitTime(ctx, r, p.Repo, head)
	if err != nil {
		out := AgeOf(p.Repo, p.Commit, head, pinnedAt, time.Time{})
		out.Error = "main head's time was not read: " + err.Error()
		return out
	}
	out := AgeOf(p.Repo, p.Commit, head, pinnedAt, headAt)
	if n, complete, err := c.behindOf(ctx, r, p.Repo, head, p.Commit); err != nil {
		out.BehindError = "the commits between the pin and main were not counted: " + err.Error()
	} else {
		out.CommitsBehind, out.BehindComplete = &n, complete
	}
	return out
}

func (c *PinAges) head(ctx context.Context, r PinReader, now time.Time, repo string) (string, error) {
	c.mu.Lock()
	k, ok := c.heads[repo]
	c.mu.Unlock()
	if ok && now.Sub(k.at) < headKeep {
		return k.commit, nil
	}
	if r.Head == nil {
		return "", errNotWired
	}
	head, err := r.Head(ctx, repo)
	if err != nil {
		return "", err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.heads == nil || len(c.heads) >= keptMax {
		c.heads = map[string]keptHead{}
	}
	c.heads[repo] = keptHead{commit: head, at: now}
	return head, nil
}

func (c *PinAges) commitTime(ctx context.Context, r PinReader, repo, commit string) (time.Time, error) {
	key := repo + "\x00" + commit
	c.mu.Lock()
	at, ok := c.times[key]
	c.mu.Unlock()
	if ok {
		return at, nil
	}
	if r.CommitTime == nil {
		return time.Time{}, errNotWired
	}
	at, err := r.CommitTime(ctx, repo, commit)
	if err != nil {
		return time.Time{}, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.times == nil || len(c.times) >= keptMax {
		c.times = map[string]time.Time{}
	}
	c.times[key] = at
	return at, nil
}

func (c *PinAges) behindOf(ctx context.Context, r PinReader, repo, head, pinned string) (int, bool, error) {
	key := repo + "\x00" + head + "\x00" + pinned
	c.mu.Lock()
	k, ok := c.behind[key]
	c.mu.Unlock()
	if ok {
		return k.n, k.complete, nil
	}
	if r.Behind == nil {
		return 0, false, errNotWired
	}
	n, complete, err := r.Behind(ctx, repo, head, pinned, behindPages)
	if err != nil {
		return 0, false, err
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.behind == nil || len(c.behind) >= keptMax {
		c.behind = map[string]keptBehind{}
	}
	c.behind[key] = keptBehind{n: n, complete: complete}
	return n, complete, nil
}

type notWired struct{}

func (notWired) Error() string { return "this platform does not read it" }

var errNotWired error = notWired{}
