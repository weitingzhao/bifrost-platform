package seenfacts_test

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
)

// 2026-12-03 (LAW-17 四, the evaluation line's deliver_failed): the walls a
// delivery pipeline's tasks are had no record of what they stopped, since
// only a CI run's failed tasks were kept (in its evidence row). A failed
// delivery's pipeline_seen record carries them; a name the vocabulary would
// refuse is left out, never the record. The control is a CI run, whose
// record carries none.
func TestAFailedDeliveryRecordsItsFailedTasks(t *testing.T) {
	at := time.Date(2026, 12, 3, 13, 0, 0, 0, time.UTC)
	run := func(kind string, tasks ...string) seenfacts.PipelineRun {
		return seenfacts.PipelineRun{Run: "r-" + kind, UID: "u", Pipeline: "bifrost-deliver-platform-prod", Kind: kind, Result: "Failed", Reason: "Failed",
			Repo: "bifrost-platform", Revision: strings.Repeat("a", 40), CreatedAt: at, StartedAt: at, CompletedAt: at, FailedTasks: tasks}
	}
	long := strings.Repeat("x", 60)
	var many []string
	for i := 0; i < 30; i++ {
		many = append(many, long)
	}
	for _, tc := range []struct {
		name string
		p    seenfacts.PipelineRun
		want string
	}{
		{"delivery", run("delivery", "agentrt-schema", "verify-digests"), "agentrt-schema,verify-digests"},
		{"a refused name is left out", run("delivery", "reason:Failed", "agentrt-schema"), "agentrt-schema"},
		{"past 1000 characters", run("delivery", many...), strings.Join(many[:16], ",")},
		{"ci keeps its own in evidence", run("ci", "test-api"), ""},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := tc.p.Body()
			got, _ := b["failed_tasks"].(string)
			if got != tc.want {
				t.Fatalf("failed_tasks = %q, want %q", got, tc.want)
			}
			if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
				t.Fatalf("the vocabulary refuses the record: %v", err)
			}
		})
	}
}
