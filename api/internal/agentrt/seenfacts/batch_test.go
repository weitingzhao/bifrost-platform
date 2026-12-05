package seenfacts_test

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
)

// 2026-12-05: metrics line asked to tell batch-candidate CI reds from a seat's own (ci_failures/wall_blocks double counts)
// A CI run that carried its branch records batch, true or false; a run
// without the annotation, and a run of another kind, keeps the body it had
// (control), so the records already written are not rewritten.
func TestACIRunRecordsWhetherItJudgedABatch(t *testing.T) {
	at := time.Date(2026, 12, 5, 13, 0, 0, 0, time.UTC)
	run := func(kind string, branched, batch bool) seenfacts.PipelineRun {
		return seenfacts.PipelineRun{Run: "r-" + kind, UID: "u", Pipeline: "bifrost-ci-platform", Kind: kind, Result: "Failed",
			Repo: "bifrost-platform", Revision: strings.Repeat("a", 40), CreatedAt: at, StartedAt: at, CompletedAt: at, Branched: branched, Batch: batch}
	}
	for _, tc := range []struct {
		name    string
		p       seenfacts.PipelineRun
		present bool
		want    bool
	}{
		{"batch candidate", run("ci", true, true), true, true},
		{"own change", run("ci", true, false), true, false},
		{"no annotation", run("ci", false, false), false, false},
		{"delivery", run("delivery", true, true), false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := tc.p.Body()
			got, present := b["batch"]
			if present != tc.present || (present && got != tc.want) {
				t.Fatalf("batch = %v (present %v), want %v (present %v)", got, present, tc.want, tc.present)
			}
			if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
				t.Fatalf("the vocabulary refuses the record: %v", err)
			}
		})
	}
}
