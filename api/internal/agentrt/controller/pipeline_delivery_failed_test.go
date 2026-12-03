package controller_test

import (
	"context"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/controller"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/seenfacts"
)

// 2026-12-03 (LAW-17 四, wall_blocks deliver_failed): a failed delivery's
// pipeline_seen record says which tasks failed, read once per run however
// many passes list it. The control is a delivery that succeeded, which is
// never asked.
func TestAFailedDeliveryIsRecordedWithItsFailedTasks(t *testing.T) {
	t.Parallel()
	pool := setup(t)
	red := completedRun("deliver-red")
	red.Result, red.Reason = "Failed", "Failed"
	green := completedRun("deliver-green")
	asked := map[string]int{}
	c := controller.Controller{DB: pool, PipelineFullEvery: time.Nanosecond, Sources: controller.Sources{
		PipelineRuns: func(context.Context) ([]seenfacts.PipelineRun, error) {
			return []seenfacts.PipelineRun{red, green}, nil
		},
		RunFailure: func(_ context.Context, run string) ([]string, []string, string, error) {
			asked[run]++
			return []string{"agentrt-schema"}, nil, "", nil
		}}}
	for i := 0; i < 2; i++ {
		if _, err := c.PipelineRecords(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if asked["deliver-red"] != 1 || asked["deliver-green"] != 0 {
		t.Fatalf("asked %v, want the failed delivery once", asked)
	}
	var got string
	must(t, eventlog.InTx(ctx, pool, func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT COALESCE(body_json->>'failed_tasks','') FROM agentrt.event WHERE event_type = 'pipeline_seen' AND body_json->>'run' = 'deliver-red' ORDER BY event_id DESC LIMIT 1`).Scan(&got)
	}))
	if got != "agentrt-schema" || pipelineSeenCount(t, pool, "deliver-red") != 1 {
		t.Fatalf("failed_tasks %q, records %d", got, pipelineSeenCount(t, pool, "deliver-red"))
	}
}
