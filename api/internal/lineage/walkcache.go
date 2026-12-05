package lineage

import (
	"context"
	"regexp"
	"slices"
	"sync"
	"time"
)

// walkCache keeps the commit walks of earlier builds so a build reads only
// what moved since (LAW-7 四; STG 2026-12-05 14:28 CT: a fresh process sent
// Gitea about 1,500 commit-page reads in ten minutes, 489 of them page 1 of
// bifrost-ui's branches, because every build of every window walked every
// branch again).
//
//   - A branch walk is kept by the branch head's sha: the history behind a
//     commit never changes, so a branch that has not moved costs no request.
//     The walk asks Gitea for the head's sha, not the branch name, so what is
//     kept is the history of that commit even if the branch moved meanwhile.
//   - A default-branch walk is kept per repository and read again only from
//     its head down to the first commit already held, then joined to what is
//     held: one page for a main that moved a few commits.
//
// The 90-, 14- and 2-day windows share it: a narrower window is answered from
// a wider walk. Entries no build used for walkKeep are dropped.
type walkCache struct {
	mu sync.Mutex
	m  map[string]*walkEntry
}

type walkEntry struct {
	commits []giteaCommit
	end     walkEnd
	// since is the window start the walk was read for: a walk that ended at
	// since answers a window starting at or after it.
	since time.Time
	used  time.Time
}

// walkKeep is how long an entry no build used stays: two builds of the
// widest window run within staleMax.
const walkKeep = 2 * staleMax

var fullSHA = regexp.MustCompile(`^[0-9a-f]{40}$`)

func newWalkCache() *walkCache { return &walkCache{m: map[string]*walkEntry{}} }

func (c *walkCache) get(key string, now time.Time) *walkEntry {
	if c == nil {
		return nil
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	e := c.m[key]
	if e != nil {
		e.used = now
	}
	return e
}

func (c *walkCache) put(key string, e *walkEntry, now time.Time) {
	if c == nil {
		return
	}
	e.used = now
	c.mu.Lock()
	c.m[key] = e
	c.mu.Unlock()
}

// prune drops what no build used since before.
func (c *walkCache) prune(before time.Time) {
	if c == nil {
		return
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for k, e := range c.m {
		if e.used.Before(before) {
			delete(c.m, k)
		}
	}
}

// answer is e's commits as a walk with since and stop would return them, and
// whether e settles that walk; false means the walk must be read again.
func (e *walkEntry) answer(since time.Time, stop func(string) bool) ([]giteaCommit, bool) {
	for i, c := range e.commits {
		if c.At.Before(since) || (stop != nil && stop(c.SHA)) {
			return e.commits[:i], true
		}
	}
	switch e.end.why {
	case walkEnded:
		return e.commits, true
	case walkStopped:
		// The commit it stopped at must stop this walk too: main only grows.
		return e.commits, stop != nil && stop(e.end.stopAt)
	case walkSince:
		return e.commits, !since.Before(e.since)
	}
	return nil, false
}

// branch walks the branch whose head is head (name when head is not a full
// sha) and keeps the walk by head.
func (c *walkCache) branch(ctx context.Context, g *gitea, repo, name, head string, since time.Time, maxPages int, stop func(string) bool, now time.Time) ([]giteaCommit, error) {
	if !fullSHA.MatchString(head) {
		return g.commits(ctx, repo, name, since, maxPages, stop)
	}
	key := g.acc.Org + "/" + repo + "@" + head
	if e := c.get(key, now); e != nil {
		if out, ok := e.answer(since, stop); ok {
			return slices.Clone(out), nil
		}
	}
	out, end, err := g.walk(ctx, repo, head, since, maxPages, stop)
	if err == nil {
		c.put(key, &walkEntry{commits: slices.Clone(out), end: end, since: since}, now)
	}
	return out, err
}

// main walks repo's default branch ref down to since, at most maxPages pages
// of commits: from its head to the first commit the last walk held, joined to
// that walk. Listing order makes the join exact for a linear main (the landing
// train rebases); a merge whose side commits come after a held one in the
// listing would be missed, so a walk that meets none of the held commits
// within maxPages is taken whole.
func (c *walkCache) main(ctx context.Context, g *gitea, repo, ref string, since time.Time, maxPages int, now time.Time) ([]giteaCommit, error) {
	key := g.acc.Org + "/" + repo + "#" + ref
	e := c.get(key, now)
	if e == nil || e.end.why == walkSince && since.Before(e.since) || e.end.why == walkLimit && since.Before(e.since) {
		out, end, err := g.walk(ctx, repo, ref, since, maxPages, nil)
		if err == nil {
			c.put(key, &walkEntry{commits: slices.Clone(out), end: end, since: since}, now)
		}
		return out, err
	}
	at := make(map[string]int, len(e.commits))
	for i, cm := range e.commits {
		at[cm.SHA] = i
	}
	fresh, end, err := g.walk(ctx, repo, ref, since, maxPages, func(sha string) bool { _, ok := at[sha]; return ok })
	if err != nil {
		return fresh, err
	}
	if end.why != walkStopped {
		c.put(key, &walkEntry{commits: slices.Clone(fresh), end: end, since: since}, now)
		return fresh, nil
	}
	joined := make([]giteaCommit, 0, len(fresh)+len(e.commits))
	joined = append(joined, fresh...)
	joined = append(joined, e.commits[at[end.stopAt]:]...)
	out, oend := trimWalk(joined, since, maxPages*pageLimit, e.end)
	c.put(key, &walkEntry{commits: out, end: oend, since: since}, now)
	return slices.Clone(out), nil
}

// trimWalk cuts a joined walk where a walk with since and at most limit
// commits would have ended; held is how the older part ended.
func trimWalk(cs []giteaCommit, since time.Time, limit int, held walkEnd) ([]giteaCommit, walkEnd) {
	for i, c := range cs {
		if c.At.Before(since) {
			return cs[:i], walkEnd{why: walkSince}
		}
		if i == limit {
			return cs[:i], walkEnd{why: walkLimit}
		}
	}
	return cs, held
}
