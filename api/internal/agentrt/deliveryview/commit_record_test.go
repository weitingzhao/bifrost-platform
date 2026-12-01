package deliveryview_test

import (
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

// A Trade commit whose delivery runs are no longer recorded: the release
// record of the delivery that brought it gives the STG times (source
// release_record); a recorded run of it is still preferred. A lane whose
// environment is not known answers both environments with its reason.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestFoldCommitDeliveryTimesFromTheReleaseRecord(t *testing.T) {
	at := time.Date(2026, 10, 22, 1, 0, 0, 0, time.UTC)
	stg := deliveryview.Placement{Deliverable: "trade-stg", Has: true, Running: "3c3c", Run: "bifrost-deliver-stg-3",
		Brought: "bifrost-deliver-stg-2", BroughtStarted: at, BroughtCompleted: at.Add(9 * time.Minute)}
	prod := deliveryview.Placement{Deliverable: "trade-prod", Prod: true, Running: "0000", Run: "bifrost-deliver-prod-1"}
	in := deliveryview.CommitDelivery{Repo: "bifrost-trade-api", Commit: commitAsked, Runs: []deliveryview.Run{}, Reach: reach(true, stg, prod)}
	st, warnings := commitStages(t, in)
	if s := st[deliveryview.StageSTG]; s.State != deliveryview.StageDone || !s.EnteredAt.Equal(at) || !s.LeftAt.Equal(at.Add(9*time.Minute)) || s.Source != "release_record" {
		t.Errorf("stg %+v", s)
	}
	if s := st[deliveryview.StageProdRelease]; s.State != deliveryview.StageCurrent {
		t.Errorf("prod %+v", s)
	}
	for _, w := range warnings {
		if w != warnings[0] {
			t.Errorf("warning %q; the record gave the time", w)
		}
	}

	// A placement whose environment is not known (research: its records are
	// image builds) answers STG and PROD both, with its reason.
	unplaced := deliveryview.Placement{Deliverable: "research", Unplaced: true, Reason: "the release records of lane research are image builds"}
	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-research", Commit: commitAsked, Runs: []deliveryview.Run{}, Reach: reach(true, unplaced)})
	for _, name := range []string{deliveryview.StageSTG, deliveryview.StageProdRelease, deliveryview.StageOnProd} {
		if s := st[name]; s.State != deliveryview.StageUnknown || s.Reason != "research: the release records of lane research are image builds" {
			t.Errorf("%s %+v", name, s)
		}
	}

	run := deliveryRun("bifrost-deliver-stg-2", "bifrost-deliver-stg", "3c3c", at.Add(time.Minute))
	in.Runs = []deliveryview.Run{run}
	st, _ = commitStages(t, in)
	if s := st[deliveryview.StageSTG]; !s.EnteredAt.Equal(run.StartedAt) || s.Source != "pipeline_seen" {
		t.Errorf("stg with its run recorded %+v", s)
	}
}
