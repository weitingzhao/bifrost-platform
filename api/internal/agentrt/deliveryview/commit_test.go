package deliveryview_test

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/deliveryview"
)

const commitAsked = "1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a"

// onMain is the stage as the answer names it.
const onMain = "on_main"

func landRun(run, outcome, landed, refusalID string, start time.Time) deliveryview.Run {
	result := "Succeeded"
	if outcome == "refused" {
		result = "Failed"
	}
	return deliveryview.Run{Run: run, Pipeline: deliveryview.LandPipeline, Kind: "other", Result: result, Revision: commitAsked,
		CreatedAt: start, StartedAt: start, CompletedAt: start.Add(2 * time.Minute), Outcome: outcome, LandedCommit: landed, RefusalID: refusalID}
}

func ciRun(run, result string, start time.Time) deliveryview.Run {
	return deliveryview.Run{Run: run, Pipeline: "bifrost-ci-platform", Kind: "ci", Result: result, Revision: commitAsked,
		CreatedAt: start, StartedAt: start, CompletedAt: start.Add(5 * time.Minute), Scope: "incremental"}
}

// fullRun is main's full CI run of the commit.
func fullRun(run, result string, start time.Time) deliveryview.Run {
	r := ciRun(run, result, start)
	r.Scope = "full"
	return r
}

func deliveryRun(run, pipeline, revision string, start time.Time) deliveryview.Run {
	return deliveryview.Run{Run: run, Pipeline: pipeline, Kind: "delivery", Result: "Succeeded", Revision: revision,
		CreatedAt: start, StartedAt: start, CompletedAt: start.Add(6 * time.Minute)}
}

func reach(onMain bool, placements ...deliveryview.Placement) deliveryview.CommitReach {
	return deliveryview.CommitReach{Main: deliveryview.MainReach{Read: true, On: onMain}, Placements: placements}
}

func commitStages(t *testing.T, in deliveryview.CommitDelivery) (map[string]deliveryview.DeliveryStage, []string) {
	t.Helper()
	list, warnings := deliveryview.FoldCommitDelivery(in)
	return externalStages(t, list), warnings
}

// A commit no work named, the whole way: CI, landed on main by its landing,
// brought to STG by a later delivery, to PROD by its own. Each time is the
// recorded run's; on_main is Gitea's yes with the landing's time.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestFoldCommitDeliveryTheWholeWay(t *testing.T) {
	at := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	ci := ciRun("ci-platform-a", "Succeeded", at)
	land := landRun("bifrost-land-a", "landed", commitAsked, "", at.Add(6*time.Minute))
	full := fullRun("ci-platform-main", "Succeeded", at.Add(9*time.Minute))
	stg := deliveryRun("bifrost-deliver-platform-9", "bifrost-deliver-platform", "2b2b", at.Add(20*time.Minute))
	prod := deliveryRun("bifrost-deliver-platform-prod-1", "bifrost-deliver-platform-prod", commitAsked, at.Add(60*time.Minute))
	st, warnings := commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{ci, land, full, stg, prod},
		Reach: reach(true,
			deliveryview.Placement{Deliverable: "platform-stg", Has: true, Running: "3c3c", Run: "bifrost-deliver-platform-11", Brought: stg.Run},
			deliveryview.Placement{Deliverable: "platform-prod", Prod: true, Has: true, Running: commitAsked, Run: prod.Run, Brought: prod.Run})})
	for _, name := range deliveryview.DeliveryStageOrder {
		if s := st[name]; name != deliveryview.StageOwnerWait && s.State != deliveryview.StageDone {
			t.Errorf("%s %+v", name, s)
		}
	}
	if s := st[deliveryview.StageHandedIn]; !s.EnteredAt.Equal(at) || s.Source != "pipeline_seen" || !s.LeftAt.Equal(at) {
		t.Errorf("handed in %+v", s)
	}
	if s := st[deliveryview.StageLandingCI]; !s.EnteredAt.Equal(at) || !s.LeftAt.Equal(land.CompletedAt) {
		t.Errorf("landing %+v; want ended by the landing", s)
	}
	if s := st[deliveryview.StageOwnerWait]; s.State != deliveryview.StageUnknown {
		t.Errorf("owner wait %+v", s)
	}
	if s := st[onMain]; !s.EnteredAt.Equal(land.CompletedAt) || s.Source != "pipeline_seen" {
		t.Errorf("on main %+v", s)
	}
	if s := st[deliveryview.StageFullCI]; !s.EnteredAt.Equal(full.StartedAt) || !s.LeftAt.Equal(full.CompletedAt) {
		t.Errorf("full ci %+v; want main's full run, not the landing's", s)
	}
	if s := st[deliveryview.StageSTG]; !s.EnteredAt.Equal(stg.StartedAt) || !s.LeftAt.Equal(stg.CompletedAt) {
		t.Errorf("stg %+v; want the delivery that brought it", s)
	}
	if s := st[deliveryview.StageOnProd]; !s.EnteredAt.Equal(prod.CompletedAt) {
		t.Errorf("on prod %+v", s)
	}
	if len(warnings) != 1 {
		t.Errorf("warnings %v", warnings)
	}
}

// Where a commit stopped says why: a refused landing (its admission id) holds
// it even with CI green; a failed CI; a failed or running delivery of it.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestFoldCommitDeliveryStopsWithItsReason(t *testing.T) {
	at := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	base := deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked}

	in := base
	in.Runs = []deliveryview.Run{ciRun("ci-platform-a", "Succeeded", at), landRun("bifrost-land-a", "refused", "", "change-id-missing", at.Add(6*time.Minute))}
	in.Reach = reach(false, deliveryview.Placement{Deliverable: "platform-stg", Running: "0000"})
	st, _ := commitStages(t, in)
	if s := st[deliveryview.StageLandingCI]; s.State != deliveryview.StageCurrent || s.Reason != "landing refused (change-id-missing): bifrost-land-a" {
		t.Errorf("refused %+v", s)
	}
	if s := st[onMain]; s.State != deliveryview.StageNotReached {
		t.Errorf("on main %+v", s)
	}

	in.Runs = []deliveryview.Run{ciRun("ci-platform-b", "Failed", at)}
	if s, _ := commitStages(t, in); s[deliveryview.StageLandingCI].Reason != "CI failed: ci-platform-b" {
		t.Errorf("CI failed %+v", s[deliveryview.StageLandingCI])
	}

	in.Runs = []deliveryview.Run{ciRun("ci-platform-a", "Succeeded", at)}
	in.Reach = reach(true, deliveryview.Placement{Deliverable: "platform-stg", Running: "0000", Failed: "bifrost-deliver-platform-3"},
		deliveryview.Placement{Deliverable: "platform-prod", Prod: true, Running: "0000"})
	st, _ = commitStages(t, in)
	if s := st[deliveryview.StageSTG]; s.State != deliveryview.StageCurrent || s.Reason != "STG delivery failed: bifrost-deliver-platform-3" {
		t.Errorf("stg failed %+v", s)
	}
	if s := st[deliveryview.StageProdRelease]; s.State != deliveryview.StageNotReached {
		t.Errorf("prod %+v", s)
	}
	in.Reach.Placements[0] = deliveryview.Placement{Deliverable: "platform-stg", Running: "0000", Underway: "bifrost-deliver-platform-4"}
	if s, _ := commitStages(t, in); s[deliveryview.StageSTG].WaitsOn != "STG delivery bifrost-deliver-platform-4" {
		t.Errorf("stg underway %+v", s[deliveryview.StageSTG])
	}
}

// What was not read is unknown with its reason and does not stop the walk:
// the runs, main, an environment, a repository no deliverable delivers. A
// commit landed as another is said in a warning; one in an environment by a
// delivery not kept is done there without a time, and said.
//
// 决定 2026-12-01：交付页收拢，提交走向只接一个读口
func TestFoldCommitDeliveryUnknownIsSaid(t *testing.T) {
	at := time.Date(2026, 12, 1, 8, 0, 0, 0, time.UTC)
	st, _ := commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Reach: deliveryview.CommitReach{Reason: "the readers of main and of the environments are not connected"}})
	for _, name := range deliveryview.DeliveryStageOrder {
		if s := st[name]; s.State != deliveryview.StageUnknown {
			t.Errorf("%s %+v; want unknown when nothing was read", name, s)
		}
	}

	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-research", Commit: commitAsked, Runs: []deliveryview.Run{},
		Reach: deliveryview.CommitReach{Main: deliveryview.MainReach{Reason: "main of bifrost-research was not read: 502"}}})
	if s := st[deliveryview.StageHandedIn]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "no run of it is recorded") {
		t.Errorf("handed in %+v", s)
	}
	if s := st[deliveryview.StageLandingCI]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "no CI or landing run") {
		t.Errorf("landing %+v", s)
	}
	if s := st[onMain]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "502") {
		t.Errorf("on main %+v", s)
	}
	for _, name := range []string{deliveryview.StageSTG, deliveryview.StageProdRelease, deliveryview.StageOnProd} {
		if s := st[name]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "delivers bifrost-research to") {
			t.Errorf("%s %+v", name, s)
		}
	}

	st, warnings := commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{ciRun("ci-platform-a", "Succeeded", at), landRun("bifrost-land-a", "landed", "4d4d", "", at.Add(6*time.Minute))},
		Reach: reach(false, deliveryview.Placement{Deliverable: "platform-stg", Has: true, Running: "5e5e", Run: "bifrost-deliver-platform-7"},
			deliveryview.Placement{Deliverable: "platform-prod", Prod: true, Reason: "the runs of bifrost-deliver-platform-prod were not read: x"})})
	if s := st[deliveryview.StageLandingCI]; s.State != deliveryview.StageDone || !s.LeftAt.Equal(at.Add(5*time.Minute)) {
		t.Errorf("landing %+v; want ended by its CI", s)
	}
	if s := st[onMain]; s.State != deliveryview.StageCurrent {
		t.Errorf("on main %+v", s)
	}
	if s := st[deliveryview.StageSTG]; s.State != deliveryview.StageDone || !s.LeftAt.IsZero() {
		t.Errorf("stg %+v", s)
	}
	if s := st[deliveryview.StageProdRelease]; s.State != deliveryview.StageUnknown || !strings.HasPrefix(s.Reason, "platform-prod: the runs") {
		t.Errorf("prod %+v", s)
	}
	joined := strings.Join(warnings, "\n")
	if !strings.Contains(joined, "landed on main as 4d4d by bifrost-land-a") || !strings.Contains(joined, "the delivery that brought it is not kept") {
		t.Errorf("warnings %v", warnings)
	}
}

// full_ci is the run PROD is judged on: main's full run, or a run of the
// commit that ran every module (question:296); a landing run that ran some
// modules is not it. It runs beside the STG delivery, so it stays current
// while STG is done and does not hold the stages after it. Runs recorded
// before pipeline_seen kept their scope leave it unknown.
//
// I63(d) 2026-12-08：get_delivery 的进度条加完整 CI 这一步
func TestFoldCommitDeliveryFullCI(t *testing.T) {
	at := time.Date(2026, 12, 8, 6, 0, 0, 0, time.UTC)
	ci := ciRun("ci-platform-a", "Succeeded", at)
	land := landRun("bifrost-land-a", "landed", commitAsked, "", at.Add(6*time.Minute))
	stg := deliveryRun("bifrost-deliver-platform-9", "bifrost-deliver-platform", commitAsked, at.Add(9*time.Minute))
	onSTG := deliveryview.Placement{Deliverable: "platform-stg", Has: true, Running: commitAsked, Run: stg.Run, Brought: stg.Run}
	notProd := deliveryview.Placement{Deliverable: "platform-prod", Prod: true, Running: "0000", Run: "bifrost-deliver-platform-prod-1"}
	running := fullRun("ci-platform-main", "", at.Add(9*time.Minute))
	running.CompletedAt = time.Time{}

	st, _ := commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{ci, land, running, stg}, Reach: reach(true, onSTG, notProd)})
	if s := st[deliveryview.StageFullCI]; s.State != deliveryview.StageCurrent || !s.EnteredAt.Equal(running.StartedAt) || s.WaitsOn != "full CI" {
		t.Errorf("full ci running beside STG %+v", s)
	}
	if s := st[deliveryview.StageSTG]; s.State != deliveryview.StageDone {
		t.Errorf("stg %+v", s)
	}
	if s := st[deliveryview.StageProdRelease]; s.State != deliveryview.StageCurrent {
		t.Errorf("prod %+v; full ci does not hold it", s)
	}

	every := ci
	every.RunModules = "*"
	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{every, land, stg}, Reach: reach(true, onSTG, notProd)})
	if s := st[deliveryview.StageFullCI]; s.State != deliveryview.StageDone || !s.LeftAt.Equal(every.CompletedAt) {
		t.Errorf("a run of every module %+v; want it counted", s)
	}

	red := fullRun("ci-platform-red", "Failed", at.Add(9*time.Minute))
	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{ci, land, red, stg}, Reach: reach(true, onSTG, notProd)})
	if s := st[deliveryview.StageFullCI]; s.State != deliveryview.StageCurrent || s.Reason != "full CI failed: ci-platform-red" {
		t.Errorf("full ci red %+v", s)
	}

	old := ci
	old.Scope = ""
	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{old, land, stg}, Reach: reach(true, onSTG, notProd)})
	if s := st[deliveryview.StageFullCI]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "before their scope was kept") {
		t.Errorf("old records %+v", s)
	}

	// Landed as another commit: the full run is that commit's.
	elsewhere := landRun("bifrost-land-b", "landed", "4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d4d", "", at.Add(6*time.Minute))
	st, _ = commitStages(t, deliveryview.CommitDelivery{Repo: "bifrost-platform", Commit: commitAsked,
		Runs: []deliveryview.Run{ci, elsewhere}, Reach: reach(false)})
	if s := st[deliveryview.StageFullCI]; s.State != deliveryview.StageUnknown || !strings.Contains(s.Reason, "landed on main as 4d4d") {
		t.Errorf("landed elsewhere %+v", s)
	}
}
