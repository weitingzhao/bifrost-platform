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

// A CI run records what it tested, as the evidence ledger reads it (no
// api-scope result is full), and the modules it ran; a delivery run records
// neither. The delivery strip's full_ci stage reads them.
//
// I63(d) 2026-12-08：get_delivery 的进度条加完整 CI 这一步
func TestACIRunRecordsItsScope(t *testing.T) {
	at := time.Date(2026, 12, 8, 6, 0, 0, 0, time.UTC)
	run := func(kind, scope, modules string) seenfacts.PipelineRun {
		return seenfacts.PipelineRun{Run: "r-" + kind, UID: "u", Pipeline: "bifrost-ci-platform", Kind: kind, Result: "Succeeded",
			Repo: "bifrost-platform", Revision: strings.Repeat("a", 40), CreatedAt: at, StartedAt: at, CompletedAt: at, Scope: scope, RunModules: modules}
	}
	for _, tc := range []struct {
		name          string
		p             seenfacts.PipelineRun
		scope, module any
	}{
		{"no api-scope result", run("ci", "", ""), "full", nil},
		{"incremental of every module", run("ci", "incremental", "*"), "incremental", "*"},
		{"delivery", run("delivery", "", ""), nil, nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			b := tc.p.Body()
			if b["scope"] != tc.scope || b["run_modules"] != tc.module {
				t.Fatalf("scope %v run_modules %v, want %v %v", b["scope"], b["run_modules"], tc.scope, tc.module)
			}
			if err := seenfacts.CheckExternal("pipeline_seen", b); err != nil {
				t.Fatalf("the vocabulary refuses the record: %v", err)
			}
		})
	}
}
