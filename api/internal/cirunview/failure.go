package cirunview

import (
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/evidence"
	"sort"
)

// FailedTask is the minimal failure observation; it conveys no passing evidence.
type FailedTask struct {
	Task       string
	Tests      []string
	NamesTests bool
	// Killed: a step of the task was ended by a signal (exit code 255).
	Killed bool
}

// Failure is what a run's failed tasks say it failed on: their names, the
// tests they name, and the class: test with a test named; build when a task
// that names its failed tests failed and named none; "" when no failed task
// names tests at all (the console's, a check) or none is kept; killed when
// no test is named and every failed task had a step killed by a signal: the
// run was cut off (a node drained under it), it did not fail a check.
func Failure(failed []FailedTask) (tasks, tests []string, class string) {
	names := false
	killed := len(failed) > 0
	seen := map[string]bool{}
	for _, f := range failed {
		tasks = append(tasks, f.Task)
		names = names || f.NamesTests
		killed = killed && f.Killed
		for _, t := range f.Tests {
			if !seen[t] {
				seen[t] = true
				tests = append(tests, t)
			}
		}
	}
	sort.Strings(tests)
	switch {
	case len(tests) > 0:
		class = evidence.FailClassTest
	case killed:
		class = evidence.FailClassKilled
	case names:
		class = evidence.FailClassBuild
	}
	return tasks, tests, class
}
