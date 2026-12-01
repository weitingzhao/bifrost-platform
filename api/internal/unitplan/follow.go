package unitplan

import (
	"fmt"
	"sync"
)

// advanceManual and advanceSTG are the values a pin's advance may take.
//
// manual: whoever needs a newer commit changes the line. stg: the pin follows
// what STG ships, the commit of that repository in the platform's current STG
// release, and the line's commit is only the fallback for a process that
// cannot read the release (TD-588: on 2026-11-21 and 2026-11-23 the console's
// ui pin lagged ui main, and every daily unit run between a console change and
// the pin's move reported a regression that was not there). When the line
// names a newer commit than the release (the commit needs a ui STG does not
// ship yet), the line's commit is planned instead: planned at the release's,
// such a commit is judged red, so it is never released to STG and the release
// never moves on (2026-12-01, platform f5171d4b and 95be463f on ui 0a4195c7).
const (
	advanceManual = "manual"
	advanceSTG    = "stg"
)

// Follower gives the commit a pin with advance stg follows now, and where it
// came from ("stg release <run>"); "" when it cannot say, and the pin keeps
// the commit its line names.
type Follower func(repo string) (commit, from string)

// Ancestry says whether older is an ancestor of newer (or the same commit) in
// repo's history.
type Ancestry func(repo, older, newer string) (bool, error)

var follow struct {
	sync.RWMutex
	f Follower
	a Ancestry
}

// ancestors keeps the answers Ancestry gave: commits do not change, so an
// answer holds for good. Failures are not kept.
var ancestors sync.Map

// SetAncestry sets how this process tells which of two commits is newer; nil
// clears it, and a pin with advance stg then takes the release's commit as
// before. The platform's assembly sets it once beside the follower.
func SetAncestry(a Ancestry) {
	follow.Lock()
	follow.a = a
	follow.Unlock()
	ancestors.Range(func(k, _ any) bool { ancestors.Delete(k); return true })
}

func isAncestor(a Ancestry, repo, older, newer string) (bool, error) {
	if older == newer {
		return true, nil
	}
	key := repo + " " + older + " " + newer
	if v, ok := ancestors.Load(key); ok {
		return v.(bool), nil
	}
	yes, err := a(repo, older, newer)
	if err != nil {
		return false, err
	}
	ancestors.Store(key, yes)
	return yes, nil
}

// SetFollower sets the follower of every plan this process builds, so the five
// places that build one (BuildFrom, ScopeOf, the unit watch, ciconfig, the
// unit dispatch) see the same commit for the same pin. nil clears it. The
// platform's assembly sets it once; a test sets it and clears it after.
func SetFollower(f Follower) {
	follow.Lock()
	follow.f = f
	follow.Unlock()
}

// pinCommit is the commit a pin is planned at: its line's commit, or for
// advance stg the newer of the follower's and the line's, with a note saying
// which and why. The release's commit is taken when the line's is its
// ancestor (or when this process cannot tell); the line's when it is newer,
// when the two histories diverged, or when which is newer cannot be read.
func pinCommit(repo string, p Pin) (commit, note string) {
	if p.Advance != advanceSTG {
		return p.Commit, ""
	}
	follow.RLock()
	f, a := follow.f, follow.a
	follow.RUnlock()
	if f == nil {
		return p.Commit, "advance stg: no follower in this process; the line's commit"
	}
	got, from := f(repo)
	if !fullID.MatchString(got) {
		return p.Commit, "advance stg: the STG release's commit could not be read; the line's commit"
	}
	if a == nil || got == p.Commit {
		return got, fmt.Sprintf("advance stg: %s", from)
	}
	if older, err := isAncestor(a, repo, p.Commit, got); err != nil {
		return p.Commit, fmt.Sprintf("advance stg: which of the line's commit and %s (%s) is newer could not be read (%v); the line's commit", short(got), from, err)
	} else if older {
		return got, fmt.Sprintf("advance stg: %s", from)
	}
	newer, err := isAncestor(a, repo, got, p.Commit)
	switch {
	case err != nil:
		return p.Commit, fmt.Sprintf("advance stg: which of the line's commit and %s (%s) is newer could not be read (%v); the line's commit", short(got), from, err)
	case newer:
		return p.Commit, fmt.Sprintf("advance stg: the line's commit is newer than %s (%s); the line's commit", short(got), from)
	default:
		return p.Commit, fmt.Sprintf("advance stg: the line's commit and %s (%s) diverged; the line's commit", short(got), from)
	}
}

func short(id string) string {
	if len(id) > 12 {
		return id[:12]
	}
	return id
}
