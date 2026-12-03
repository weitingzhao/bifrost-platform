package headrelease

import (
	"context"
	"testing"
)

// ancestryWorld is world that can tell commits apart: history[repo] lists
// commits oldest first.
type ancestryWorld struct {
	*world
	history map[string][]string
}

func (w ancestryWorld) Contains(_ context.Context, repo, ancestor, commit string) (bool, error) {
	pos := map[string]int{}
	for i, c := range w.history[repo] {
		pos[c] = i
	}
	a, okA := pos[ancestor]
	c, okC := pos[commit]
	return okA && okC && a <= c, nil
}

// 2026-12-03: a delivery started by hand put ui 0d4d474 on STG; the next
// head delivery took the ui its head's CI ran with, a307032, and the
// console's changes were gone (09:42Z -> 09:47Z, again 10:34Z -> 10:39Z).
// The environment's ui, newer than the CI's, stays. The control: an
// environment ui older than the CI's, or one the history does not hold,
// gives way to the CI's.
// 2026-12-03 (the coordinator's question on land-78fs9): a newer ui that is
// not on ui's main (a branch run by hand) gives way too, or PROD would copy
// it from STG; "off main gives way" is that case, "newer stays" its control.
func TestAHeadDeliveryKeepsANewerUIThanItsCIRanWith(t *testing.T) {
	for _, tc := range []struct {
		name, running, head, want string
	}{
		{"newer stays", "u3", "u3", "u3"},
		{"older gives way", "u0", "u3", "u1"},
		{"unknown gives way", "ux", "u3", "u1"},
		{"off main gives way", "u3", "u2", "u1"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			base := newWorld()
			w := ancestryWorld{world: base, history: map[string][]string{"bifrost-ui": {"u0", "u1", "u2", "u3"}}}
			base.heads["bifrost-platform"] = "b"
			base.heads["bifrost-ui"] = tc.head
			base.green("b")
			base.runs["bifrost-deliver-platform"] = []Run{{Name: "by-hand", Status: RunSucceeded,
				Params: map[string]string{"revision": "a", "uiRevision": tc.running, "infraRevision": "i1"}}}
			out, err := Step(context.Background(), w, platform)
			if err != nil || out.Action != Started {
				t.Fatalf("%s (%s) %v", out.Action, out.Why, err)
			}
			if out.Commits["uiRevision"] != tc.want || out.Commits["infraRevision"] != "i1" {
				t.Fatalf("started %v, want ui %s", out.Commits, tc.want)
			}
		})
	}
}

// A World that cannot tell commits apart releases what CI tested, as before.
func TestWithoutAncestryTheCIsUIIsReleased(t *testing.T) {
	w := newWorld()
	w.heads["bifrost-platform"] = "b"
	w.green("b")
	w.runs["bifrost-deliver-platform"] = []Run{{Name: "by-hand", Status: RunSucceeded,
		Params: map[string]string{"revision": "a", "uiRevision": "u3", "infraRevision": "i1"}}}
	out := step(t, w, platform, Started)
	if out.Commits["uiRevision"] != "u1" {
		t.Fatalf("started %v", out.Commits)
	}
}
