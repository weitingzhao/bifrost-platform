package ledger

import (
	"testing"
	"time"
)

// 2026-12-05, 10-cockpit/I2 read 29 bifrost-engine and 20 bifrost-trade-infra
// commits "on main, not on PROD" while PROD ran them: the engine reaches PROD
// by an infra commit pinning its image, an overlay under platform-prod by
// Argo's auto-sync, and neither leaves a release record.

var reachApps = []SyncedApp{
	{Prod: true, AutomatedSync: true,
		SourceRepo: "http://gitea.cicd.svc.cluster.local:3000/bifrost/bifrost-trade-infra.git",
		SourcePath: "k8s/overlays/platform-prod", Revision: "r9"},
	// Not auto-synced: its path never counts (positive control of the rule's
	// condition).
	{Prod: true, AutomatedSync: false,
		SourceRepo: "http://gitea/bifrost/bifrost-trade-infra.git", SourcePath: "k8s/overlays/prod", Revision: "r9"},
}

type reachFake struct {
	files map[string][]string
	anc   map[string]bool // repo@older@newer
}

func (f reachFake) facts(apps []SyncedApp) reachFacts {
	return reachFacts{
		apps: apps,
		files: func(repo, sha string) ([]string, bool) {
			fs, ok := f.files[repo+"@"+sha]
			return fs, ok
		},
		ancestor: func(repo, older, newer string) (bool, bool) {
			yes, ok := f.anc[repo+"@"+older+"@"+newer]
			return yes, ok
		},
	}
}

func TestGitopsReachInfraUnderAnAutoSyncedProdPath(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "a1", At: t0, Landed: true},                // under, synced: live
		{Repo: "bifrost-trade-infra", SHA: "a2", At: t0.Add(time.Hour), Landed: true}, // under, after the synced revision
		{Repo: "bifrost-trade-infra", SHA: "a3", At: t0, Landed: true},                // under the not auto-synced app
		{Repo: "bifrost-trade-infra", SHA: "a4", At: t0, Landed: true},                // one file outside the path
		{Repo: "bifrost-trade-infra", SHA: "a5", At: t0, Landed: true},                // files not read yet
	}
	f := reachFake{
		files: map[string][]string{
			"bifrost-trade-infra@a1": {"k8s/overlays/platform-prod/ui-engine.yaml"},
			"bifrost-trade-infra@a2": {"k8s/overlays/platform-prod/kustomization.yaml"},
			"bifrost-trade-infra@a3": {"k8s/overlays/prod/api.yaml"},
			"bifrost-trade-infra@a4": {"k8s/overlays/platform-prod/x.yaml", "k8s/base/y.yaml"},
		},
		anc: map[string]bool{
			"bifrost-trade-infra@a1@r9": true,
			"bifrost-trade-infra@a2@r9": false,
			"bifrost-trade-infra@a3@r9": true,
			"bifrost-trade-infra@a4@r9": true,
		},
	}
	want := applyGitopsReach(commits, f.facts(reachApps))
	if !commits[0].ProdAt.Equal(t0) {
		t.Fatalf("a1 under an auto-synced PROD path and synced: ProdAt %v", commits[0].ProdAt)
	}
	for i := 1; i < 5; i++ {
		if !commits[i].ProdAt.IsZero() {
			t.Fatalf("%s must stay not live, got %v", commits[i].SHA, commits[i].ProdAt)
		}
	}
	if len(want) != 1 || want[0].kind != "files" || want[0].sha != "a5" {
		t.Fatalf("the only missing read is a5's files: %+v", want)
	}
	// A commit a release already carries keeps its reach.
	rel := t0.Add(-time.Hour)
	commits = []Commit{{Repo: "bifrost-trade-infra", SHA: "a1", At: t0, Landed: true, ProdAt: rel}}
	applyGitopsReach(commits, f.facts(reachApps))
	if !commits[0].ProdAt.Equal(rel) {
		t.Fatalf("an existing reach is not replaced: %v", commits[0].ProdAt)
	}
}

func TestGitopsReachEngineUpToTheSyncedPin(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 20, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "p1", At: t0, Landed: true, Subject: "platform-prod: ui-engine e0e14cf6 (STG-checked)"},
		// A newer pin not synced yet: the synced one above still decides.
		{Repo: "bifrost-trade-infra", SHA: "p2", At: t0.Add(2 * time.Hour), Landed: true, Subject: "platform-prod: ui-engine f0b89ae1 (STG-checked)"},
		{Repo: "bifrost-engine", SHA: "e0e14cf6436acfb29aed143a471120d9ca0a3544", At: t0.Add(-time.Hour), Landed: true},
		{Repo: "bifrost-engine", SHA: "d1", At: t0.Add(-2 * time.Hour), Landed: true},
		{Repo: "bifrost-engine", SHA: "f0b89ae1c", At: t0.Add(time.Hour), Landed: true},
	}
	f := reachFake{
		files: map[string][]string{
			"bifrost-trade-infra@p1": {"k8s/overlays/platform-prod/ui-engine.yaml"},
			"bifrost-trade-infra@p2": {"k8s/overlays/platform-prod/ui-engine.yaml"},
		},
		anc: map[string]bool{
			"bifrost-trade-infra@p1@r9": true,
			"bifrost-trade-infra@p2@r9": false,
			"bifrost-engine@e0e14cf6436acfb29aed143a471120d9ca0a3544@e0e14cf6436acfb29aed143a471120d9ca0a3544": true,
			"bifrost-engine@d1@e0e14cf6436acfb29aed143a471120d9ca0a3544":                                       true,
			"bifrost-engine@f0b89ae1c@e0e14cf6436acfb29aed143a471120d9ca0a3544":                                false,
		},
	}
	applyGitopsReach(commits, f.facts(reachApps))
	if !commits[2].ProdAt.Equal(t0) || !commits[3].ProdAt.Equal(t0) {
		t.Fatalf("the pinned engine commit and its ancestor reach PROD at the pin: %v %v", commits[2].ProdAt, commits[3].ProdAt)
	}
	// Positive control: the engine commit after the pin stays not live.
	if !commits[4].ProdAt.IsZero() {
		t.Fatalf("an engine commit after the pin must stay not live: %v", commits[4].ProdAt)
	}
	// The pin commits themselves are infra manifests under the path: p1 is live.
	if !commits[0].ProdAt.Equal(t0) || !commits[1].ProdAt.IsZero() {
		t.Fatalf("p1 live, p2 not: %v %v", commits[0].ProdAt, commits[1].ProdAt)
	}
}

func TestGitopsReachUnreadableLeavesEverythingNotLive(t *testing.T) {
	t0 := time.Date(2026, 12, 4, 20, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "p1", At: t0, Landed: true, Subject: "platform-prod: ui-engine e0e14cf6 (STG-checked)"},
		{Repo: "bifrost-engine", SHA: "e0e14cf6436acfb29aed143a471120d9ca0a3544", At: t0, Landed: true},
	}
	// No applications read (Argo unreachable): nothing changes, nothing asked.
	if want := applyGitopsReach(commits, reachFake{}.facts(nil)); len(want) != 0 || !commits[0].ProdAt.IsZero() || !commits[1].ProdAt.IsZero() {
		t.Fatalf("no applications: nothing live, nothing to read; got %+v", want)
	}
	// Applications read but the pin's files not yet: the engine stays as it is.
	want := applyGitopsReach(commits, reachFake{}.facts(reachApps))
	if !commits[1].ProdAt.IsZero() {
		t.Fatalf("an unsettled pin marks no engine commit live")
	}
	if len(want) == 0 {
		t.Fatalf("the pin's files are asked for")
	}
}

// 2026-12-05: on PROD the newest engine pin sat behind 90 days of infra
// commits in the read queue and no engine commit was settled. The pin's
// read comes first, then the newest infra commits.
func TestGitopsReachReadsThePinFirst(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "old", At: t0.Add(-48 * time.Hour), Landed: true},
		{Repo: "bifrost-trade-infra", SHA: "new", At: t0, Landed: true},
		{Repo: "bifrost-trade-infra", SHA: "pin", At: t0.Add(-24 * time.Hour), Landed: true, Subject: "platform-prod: ui-engine e1e1e1e1 (x)"},
		{Repo: "bifrost-engine", SHA: "e1e1e1e1aa", At: t0.Add(-25 * time.Hour), Landed: true},
	}
	want := applyGitopsReach(commits, reachFake{}.facts(reachApps))
	if len(want) < 3 || want[0].sha != "pin" || want[1].sha != "new" || want[2].sha != "old" {
		t.Fatalf("read order: %+v", want)
	}
}
