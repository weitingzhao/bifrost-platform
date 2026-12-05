package coord

import (
	"sort"
)

// A seat outlives the session that sits it: when the roster moves a seat to
// a new session (a change of account, a fresh thread), mail and tasks follow
// the seat. Successors maps each thread a seat left to the thread that sits
// that seat now; the platform reads it from the roster's own history
// (task m_01M92N7S937BYQA8BFS4WAXH5P, 2026-12-05: after a change of account
// letters and tasks stayed with the old threads). Only a thread that sits nothing now is mapped, and only when
// every seat it left went to one thread: a thread still sitting a seat, or
// one whose seats split between threads, keeps its own address.
type Successors map[string]string

// RosterAt is one version of the roster, oldest first in a history: each
// seat id to the thread that sat it then (rows with a session, not ended).
type RosterAt = map[string]string

// Succession reads the successors out of the roster's versions, oldest first;
// now is the roster as it stands (seat id to thread) and sitting every thread
// that sits, liaises or is listed as outside a seat now.
func Succession(history []RosterAt, now RosterAt, sitting map[string]bool) Successors {
	to := map[string]map[string]bool{}
	for _, at := range history {
		for seat, old := range at {
			cur, ok := now[seat]
			if !ok || cur == "" || old == "" || old == cur || sitting[old] {
				continue
			}
			if to[old] == nil {
				to[old] = map[string]bool{}
			}
			to[old][cur] = true
		}
	}
	out := Successors{}
	for old, curs := range to {
		if len(curs) != 1 {
			continue
		}
		for cur := range curs {
			out[old] = cur
		}
	}
	return out
}

// Of is the thread mail to actor goes to: its successor, or actor itself.
func (s Successors) Of(actor string) string {
	if next, ok := s[actor]; ok {
		return next
	}
	return actor
}

// Predecessors are the threads whose seats actor sits now, sorted.
func (s Successors) Predecessors(actor string) []string {
	var out []string
	for old, cur := range s {
		if cur == actor {
			out = append(out, old)
		}
	}
	sort.Strings(out)
	return out
}

// Same says a and b are one correspondent: the same thread, or a seat's
// earlier and present thread.
func (s Successors) Same(a, b string) bool { return a == b || s.Of(a) == s.Of(b) }

// Forward is where a letter of kind to an actor goes, and the address it
// was sent to when that is another ("" when it goes where it was sent): a
// thread a seat moved away from goes on to the thread that sits it now
// (Successors), and an ask to a script mailbox to the seat it works for
// (DeskOwners: a script takes orders and answers no ask; 2026-12-04 an ask
// to the work desk waited unread past four hours and rang the coordinator).
func (r Roster) Forward(to, kind string) (string, string) {
	from := to
	to = r.Successors.Of(to)
	if owner := r.DeskOwners[to]; owner != "" && kind == "ask" {
		to = owner
	}
	if to == from {
		return to, ""
	}
	return to, from
}
