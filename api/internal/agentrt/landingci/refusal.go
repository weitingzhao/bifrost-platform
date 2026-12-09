package landingci

import (
	"context"
	"regexp"
	"strings"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/landing"
	"github.com/weitingzhao/bifrost-platform/api/internal/notice"
)

var (
	// refusedRun is the CI run a landing's refusal names.
	refusedRun = regexp.MustCompile(`\bci-(?:platform|infra)-[a-z0-9]{5}\b`)
	// tellingLine is a log line that says what went wrong: a failed test, an
	// error, code-health's verdict on one metric.
	tellingLine = regexp.MustCompile(`--- FAIL|^\s*FAIL|^FAILED |^code-health: .*(increased|exceed)|^\s*\[OVER|[Ee]rror:|: error |AssertionError`)
	// newHits opens code-health's list of the places this change added.
	newHits = regexp.MustCompile(`^new since `)
)

// Bounds of a refusal's detail: it rides in a letter, beside the refusal.
const (
	refusalTasks     = 4
	refusalLines     = 4
	refusalLineBytes = 160
	refusalReadLimit = 10 * time.Second
)

// RefusalDetail is the landing's refusal with what its CI run failed on: each
// failed pipeline task and the lines of its log that say why (a pusher was
// told only "no CI run that counts succeeded" while code-health had failed:
// land-b2fn4, 2026-12-09). The refusal unchanged when it names no run or the
// run cannot be read: the detail is a hint, never a reason to lose the letter.
func (c *Client) RefusalDetail(ctx context.Context, refusal string) string {
	run := refusedRun.FindString(refusal)
	if run == "" {
		return refusal
	}
	ctx, cancel := context.WithTimeout(ctx, refusalReadLimit)
	defer cancel()
	f, err := c.Failure(ctx, run)
	if err != nil {
		return refusal
	}
	var tasks []string
	for _, t := range f.TaskRuns {
		if t.PipelineTask == "" || len(tasks) == refusalTasks {
			continue
		}
		said := t.PipelineTask
		if lines := tellingLines(t); len(lines) > 0 {
			said += " (" + strings.Join(lines, " | ") + ")"
		}
		tasks = append(tasks, said)
	}
	if len(tasks) == 0 {
		return refusal
	}
	return refusal + ". Failed in " + run + ": " + notice.Redact(strings.Join(tasks, "; "))
}

// tellingLines are the lines of a failed task's log that say why, the last
// line when none does.
func tellingLines(t landing.CIFailedTask) []string {
	var out []string
	last, hits := "", false
	for _, line := range strings.Split(t.LogTail, "\n") {
		said := strings.TrimSpace(line)
		if said == "" {
			continue
		}
		last = said
		if newHits.MatchString(line) {
			hits = true
			continue
		}
		// Its list is indented and ends at the first line that is not.
		hits = hits && (strings.HasPrefix(line, " ") || strings.HasPrefix(line, "\t"))
		if (hits && !strings.HasPrefix(said, "(none")) || tellingLine.MatchString(line) {
			if len(out) < refusalLines {
				out = append(out, cutFront(said, refusalLineBytes))
			}
		}
	}
	if len(out) == 0 && last != "" {
		out = append(out, cutFront(last, refusalLineBytes))
	}
	return out
}
