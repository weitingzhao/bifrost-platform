package ledger

import (
	"context"
	"strings"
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
	lists map[string]map[string][]string // path@revision -> the commits it has under the path, with their files
	anc   map[string]bool                // repo@older@newer
	// bases is an app's kustomization dirs by path@revision; nil: files
	// are not read (only the source path counts).
	bases map[string][]string
}

func (f reachFake) facts(apps []SyncedApp) reachFacts {
	return reachFacts{
		apps: apps,
		under: func(dir, rev string) (map[string][]string, bool) {
			l, ok := f.lists[dir+"@"+rev]
			return l, ok
		},
		bases: func(a SyncedApp) ([]string, bool) {
			if f.bases == nil {
				return nil, true
			}
			b, ok := f.bases[a.SourcePath+"@"+a.Revision]
			return b, ok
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
		{Repo: "bifrost-trade-infra", SHA: "a1", At: t0, Landed: true},                   // under, synced: live
		{Repo: "bifrost-trade-infra", SHA: "a2", At: t0.Add(time.Hour), Landed: true},    // under, after the synced revision
		{Repo: "bifrost-trade-infra", SHA: "a3", At: t0, Landed: true},                   // under the not auto-synced app
		{Repo: "bifrost-trade-infra", SHA: "a4", At: t0, Landed: true},                   // one file outside the path
		{Repo: "bifrost-trade-infra", SHA: "a6", At: t0, Landed: true, LandedSHA: "a6m"}, // rebased on landing: read by its main commit
	}
	// r9's list under platform-prod: a2 came after r9, so it is not in it;
	// a3 is under the app that does not sync on its own.
	f := reachFake{lists: map[string]map[string][]string{
		"k8s/overlays/platform-prod@r9": {
			"a1":  {"k8s/overlays/platform-prod/ui-engine.yaml"},
			"a4":  {"k8s/overlays/platform-prod/x.yaml", "k8s/base/y.yaml"},
			"a6m": {"k8s/overlays/platform-prod/ui-engine.yaml"},
		},
	}}
	want := applyGitopsReach(commits, f.facts(reachApps))
	if !commits[0].ProdAt.Equal(t0) || !commits[4].ProdAt.Equal(t0) {
		t.Fatalf("a1 and a6 under an auto-synced PROD path and synced: ProdAt %v %v", commits[0].ProdAt, commits[4].ProdAt)
	}
	for i := 1; i < 4; i++ {
		if !commits[i].ProdAt.IsZero() {
			t.Fatalf("%s must stay not live, got %v", commits[i].SHA, commits[i].ProdAt)
		}
	}
	if len(want) != 0 {
		t.Fatalf("the list is read: nothing is missing: %+v", want)
	}
	// Before the list is read every infra commit stays as it is, and the one
	// read asked for is the list (not a read per commit).
	fresh := []Commit{{Repo: "bifrost-trade-infra", SHA: "a1", At: t0, Landed: true}, {Repo: "bifrost-trade-infra", SHA: "a4", At: t0, Landed: true}}
	want = applyGitopsReach(fresh, reachFake{}.facts(reachApps))
	if !fresh[0].ProdAt.IsZero() || len(want) != 1 || want[0].kind != "path" || want[0].sha != "k8s/overlays/platform-prod" || want[0].newer != "r9" {
		t.Fatalf("one path list asked for, nothing live: %+v %v", want, fresh[0].ProdAt)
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
		lists: map[string]map[string][]string{
			"k8s/overlays/platform-prod@r9": {"p1": {"k8s/overlays/platform-prod/ui-engine.yaml"}},
		},
		anc: map[string]bool{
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
	// Applications read but the path list not yet: the engine stays as it is.
	want := applyGitopsReach(commits, reachFake{}.facts(reachApps))
	if !commits[1].ProdAt.IsZero() {
		t.Fatalf("an unsettled pin marks no engine commit live")
	}
	if len(want) == 0 {
		t.Fatalf("the path list is asked for")
	}
}

// 2026-12-05: on PROD the newest engine pin sat behind 90 days of infra
// commits in the read queue, and after the fix a commit two days old was
// still unread an hour after a restart. The path list comes first, then the
// engine reads, newest first.
func TestGitopsReachReadsThePathListFirst(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "pin", At: t0.Add(-24 * time.Hour), Landed: true, Subject: "platform-prod: ui-engine e1e1e1e1 (x)"},
		{Repo: "bifrost-engine", SHA: "e1e1e1e1aa", At: t0.Add(-25 * time.Hour), Landed: true},
		{Repo: "bifrost-engine", SHA: "e0", At: t0.Add(-30 * time.Hour), Landed: true},
	}
	f := reachFake{lists: map[string]map[string][]string{}}
	want := applyGitopsReach(commits, f.facts(reachApps))
	if len(want) != 1 || want[0].kind != "path" {
		t.Fatalf("the pin is unsettled until the list is read: %+v", want)
	}
	f.lists["k8s/overlays/platform-prod@r9"] = map[string][]string{"pin": {"k8s/overlays/platform-prod/ui-engine.yaml"}}
	want = applyGitopsReach(commits, f.facts(reachApps))
	if len(want) != 2 || want[0].sha != "e1e1e1e1aa" || want[1].sha != "e0" {
		t.Fatalf("engine reads newest first: %+v", want)
	}
}

// Origin: 事故 2026-12-05, 10-cockpit/I2 read 12 engine commits not on PROD
// after the newest synced pin named an engine commit the lineage does not
// keep: the rule found no pinned commit and settled nothing. The pin's own
// sha decides; the commit after it stays not live (control).
func TestGitopsReachEnginePinOfAnUnkeptCommit(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 16, 47, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "p1", At: t0, Landed: true, Subject: "platform-prod: ui-engine 654b23bd2a840623693cfbc006f4ccb50d65721c (STG-checked)"},
		{Repo: "bifrost-engine", SHA: "c760a62e", At: t0.Add(-72 * time.Hour), Landed: true},
		{Repo: "bifrost-engine", SHA: "after", At: t0.Add(time.Hour), Landed: true},
	}
	pin := "654b23bd2a840623693cfbc006f4ccb50d65721c"
	f := reachFake{
		lists: map[string]map[string][]string{
			"k8s/overlays/platform-prod@r9": {"p1": {"k8s/overlays/platform-prod/ui-engine.yaml"}},
		},
		anc: map[string]bool{"bifrost-engine@c760a62e@" + pin: true, "bifrost-engine@after@" + pin: false},
	}
	applyGitopsReach(commits, f.facts(reachApps))
	if !commits[1].ProdAt.Equal(t0) {
		t.Fatalf("an engine commit before the pin reaches PROD at the pin: %v", commits[1].ProdAt)
	}
	if !commits[2].ProdAt.IsZero() {
		t.Fatalf("an engine commit after the pin must stay not live: %v", commits[2].ProdAt)
	}
}

// 2026-12-05, Foundation (m_01M93TQGJBHJ5CD90CQGEG4XH2): infra f9d130ee
// changed k8s/base-platform/manifest.yaml, which the platform-prod overlay
// builds from, and 080b4a6b changed both platform overlays' clusters.yaml;
// Argo applied both, the ledger read them not on PROD.
func TestGitopsReachKustomizeBasesAndBothOverlays(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 1, 0, 0, 0, time.UTC)
	apps := append([]SyncedApp{{Prod: false, AutomatedSync: true,
		SourceRepo: "http://gitea/bifrost/bifrost-trade-infra.git", SourcePath: "k8s/overlays/platform-stg", Revision: "r9"}}, reachApps...)
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "b1", At: t0, Landed: true}, // base-platform only
		{Repo: "bifrost-trade-infra", SHA: "b2", At: t0, Landed: true}, // both overlays
		{Repo: "bifrost-trade-infra", SHA: "b3", At: t0, Landed: true}, // platform-prod and a path nothing syncs on its own
		{Repo: "bifrost-trade-infra", SHA: "b4", At: t0, Landed: true}, // platform-stg only: no PROD reach
	}
	lists := map[string]map[string][]string{
		"k8s/overlays/platform-prod@r9": {
			"b2": {"k8s/overlays/platform-prod/config/clusters.yaml", "k8s/overlays/platform-stg/config/clusters.yaml"},
			"b3": {"k8s/overlays/platform-prod/x.yaml", "k8s/overlays/prod/y.yaml"},
		},
		"k8s/base-platform@r9":              {"b1": {"k8s/base-platform/manifest.yaml"}},
		"k8s/components/platform-config@r9": {},
	}
	// Before the kustomization is read, a base's commit is not settled and
	// the read is asked for.
	f := reachFake{lists: lists, bases: map[string][]string{}}
	cs := append([]Commit{}, commits...)
	want := applyGitopsReach(cs, f.facts(apps))
	if !cs[0].ProdAt.IsZero() || len(want) == 0 || want[0].kind != "kustomize" && want[0].kind != "path" {
		t.Fatalf("unread kustomization: %+v want %+v", cs[0], want)
	}
	asked := false
	for _, w := range want {
		asked = asked || w.kind == "kustomize" && w.sha == "k8s/overlays/platform-prod"
	}
	if !asked {
		t.Fatalf("kustomization read not asked: %+v", want)
	}
	f.bases = map[string][]string{"k8s/overlays/platform-prod@r9": {"k8s/base-platform", "k8s/components/platform-config"}}
	cs = append([]Commit{}, commits...)
	applyGitopsReach(cs, f.facts(apps))
	if cs[0].ProdAt.IsZero() || cs[1].ProdAt.IsZero() {
		t.Fatalf("base and both overlays: %+v %+v", cs[0], cs[1])
	}
	// Controls: a file under a path no application syncs on its own keeps
	// the commit off PROD; a commit only in the STG overlay has no PROD reach.
	if !cs[2].ProdAt.IsZero() || !cs[3].ProdAt.IsZero() {
		t.Fatalf("controls: %+v %+v", cs[2], cs[3])
	}
}

func TestKustomizeDirs(t *testing.T) {
	body := "resources:\n  - ../../base-platform\n  - config/x.yaml\n  - https://example/remote\ncomponents:\n  - ../../components/platform-config/\n  - ../../base-platform\n"
	got := kustomizeDirs("k8s/overlays/platform-prod", body)
	if len(got) != 2 || got[0] != "k8s/base-platform" || got[1] != "k8s/components/platform-config" {
		t.Fatalf("dirs: %v", got)
	}
	if got := kustomizeDirs("k8s", "  - ../../../etc\n"); len(got) != 0 {
		t.Fatalf("outside the repository: %v", got)
	}
}

// 2026-12-05, 5-approvals/I13 class 1: research and plugin commits read "on
// main, not on PROD" while PROD ran their images; delivery's released read
// says what PROD runs of each (decision m_01M94XJTJCNMCERGYZN4PHZ51A).
// Rule 3: the running commit and its ancestors reach PROD at when it began to
// run; a repository delivery cannot read marks its commits ReachUnknown, and
// such an item reads unknown, not pending. Positive controls: a commit after
// the running one stays not live; a repository not read yet asks for the
// read and marks nothing.
func TestGitopsReachPinnedReposByWhatProdRuns(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	commits := []Commit{
		{Repo: "bifrost-research", SHA: "r2", At: t0, Landed: true},
		{Repo: "bifrost-research", SHA: "r1", At: t0.Add(-time.Hour), Landed: true},
		{Repo: "bifrost-research", SHA: "r3", At: t0.Add(time.Hour), Landed: true},
		{Repo: "bifrost-platform-plugin", SHA: "p1", At: t0, Landed: true},
		{Repo: "bifrost-platform-plugin-flex-query", SHA: "q1", At: t0, Landed: true},
	}
	f := reachFake{anc: map[string]bool{"bifrost-research@r1@r2": true, "bifrost-research@r3@r2": false}}
	facts := f.facts(nil)
	facts.prodRuns = func(repo string) (ProdRunning, bool) {
		switch repo {
		case "bifrost-research":
			return ProdRunning{Commit: "r2", At: t0.Add(30 * time.Minute), Known: true}, true
		case "bifrost-platform-plugin":
			return ProdRunning{}, true
		}
		return ProdRunning{}, false
	}
	want := applyGitopsReach(commits, facts)
	at := t0.Add(30 * time.Minute)
	if !commits[0].ProdAt.Equal(at) || !commits[1].ProdAt.Equal(at) {
		t.Fatalf("running commit and its ancestor reach PROD when it began to run: %v %v", commits[0].ProdAt, commits[1].ProdAt)
	}
	if !commits[2].ProdAt.IsZero() || commits[2].ReachUnknown {
		t.Fatalf("a commit after the running one stays not live: %+v", commits[2])
	}
	if !commits[3].ReachUnknown || !commits[3].ProdAt.IsZero() {
		t.Fatalf("a plugin delivery cannot read is unknown: %+v", commits[3])
	}
	// Until its read comes back it reads unread, not "not on PROD" (PROD
	// 2026-12-06 after the 17:33 CT release, m_01M96VCBM5DZ73M6G24WHK4171).
	if !commits[4].ReachUnknown || len(want) != 1 || want[0] != (reachRead{kind: "running", repo: "bifrost-platform-plugin-flex-query"}) {
		t.Fatalf("an unread repository asks for its read and reads unknown meanwhile: %+v %+v", commits[4], want)
	}

	st := stateOf(Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W"}}, []Commit{
		{Repo: "bifrost-research", SHA: "r2", Work: []string{"W"}, Landed: true, ProdAt: at},
		{Repo: "bifrost-platform-plugin", SHA: "p1", Work: []string{"W"}, Landed: true, ReachUnknown: true},
	}, Verdict{}, false, t0)
	if st.Status != StateUnknown || st.Progress == nil || st.Progress.Done != 1 {
		t.Fatalf("an item whose other commits' reach is not read: %s %q %+v, want unknown 1 of 2", st.Status, st.Reason, st.Progress)
	}
	r := newRollup()
	r.add(ItemView{ID: "l/I1", State: st, MeasuredBy: MeasuredByCommits})
	if r.ItemsUnknown != 1 || r.ItemsNotStarted != 0 {
		t.Fatalf("rollup: unknown %d not started %d, want 1 and 0", r.ItemsUnknown, r.ItemsNotStarted)
	}
}

// 2026-12-05, foundation m_01M93TQG class 3: infra commits of October read
// "not on main" while main held them; lineage read main only in part and
// now says so (main_unread). The ledger reads such a commit unknown.
// Positive control: a commit not on main with main read whole stays pending.
func TestMainReadInPartReadsUnknown(t *testing.T) {
	now := time.Date(2026, 12, 5, 20, 0, 0, 0, time.UTC)
	e := Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W"}}
	st := stateOf(e, []Commit{{Repo: "bifrost-trade-infra", SHA: "a1", Work: []string{"W"}, MainUnread: true}}, Verdict{}, false, now)
	if st.Status != StateUnknown || len(st.Evidence) != 1 || !strings.Contains(st.Evidence[0].Note, "main read only in part") {
		t.Fatalf("main read in part: %s %q %+v", st.Status, st.Reason, st.Evidence)
	}
	st = stateOf(e, []Commit{{Repo: "bifrost-trade-infra", SHA: "a1", Work: []string{"W"}}}, Verdict{}, false, now)
	if st.Status != StatePending {
		t.Fatalf("not on main, main read whole: %s %q", st.Status, st.Reason)
	}
}

// 2026-12-06, 10-cockpit/I23: infra 54179c9d (ci-platform Pipeline) was
// applied by plan 2948f6fb and 632ac6ff (laws-checkup) by plan a67379d7, both
// main's head when planned, and read "on STG, not on PROD" for ever: an apply
// counted only for the commit its plan names (m_01M971ZK6HSXW5BEJPY3CZ15PP).
func TestGitopsReachAppliedManifestsByPath(t *testing.T) {
	t0 := time.Date(2026, 12, 5, 18, 0, 0, 0, time.UTC)
	pipe := "k8s/cicd/tekton/pipeline-ci-platform.yaml"
	commits := []Commit{
		{Repo: "bifrost-trade-infra", SHA: "c1", At: t0, Landed: true},                    // the pipeline, before the plan: applied
		{Repo: "bifrost-trade-infra", SHA: "c2", At: t0, Landed: true},                    // the pipeline and a skill: applied
		{Repo: "bifrost-trade-infra", SHA: "c3", At: t0, Landed: true},                    // the pipeline and an unapplied manifest
		{Repo: "bifrost-trade-infra", SHA: "c4", At: t0.Add(3 * time.Hour), Landed: true}, // after the newest plan: not in its list
		{Repo: "bifrost-trade-infra", SHA: "c5", At: t0, Landed: true},                    // a file under an applied directory
	}
	first := ManifestApply{Path: pipe, Rev: "p1", PlanAt: t0.Add(30 * time.Minute), At: t0.Add(31 * time.Minute), Run: "apply-plan-p1-a"}
	later := ManifestApply{Path: pipe, Rev: "p2", PlanAt: t0.Add(2 * time.Hour), At: t0.Add(2*time.Hour + time.Minute), Run: "apply-plan-p2-b"}
	dir := ManifestApply{Path: "k8s/monitoring/laws-checkup", Rev: "p3", PlanAt: t0.Add(time.Hour), At: t0.Add(61 * time.Minute), Run: "apply-plan-p3-c"}
	lists := map[string]map[string][]string{
		pipe + "@p2": {
			"c1": {pipe},
			"c2": {pipe, "agent-config/skills/x/SKILL.md"},
			"c3": {pipe, "k8s/base/other.yaml"},
		},
		"k8s/monitoring/laws-checkup@p3": {"c5": {"k8s/monitoring/laws-checkup/cronjob.yaml"}},
	}
	f := reachFake{}.facts(nil)
	f.applies = []ManifestApply{later, dir, first}
	f.appliedUnder = func(p, rev string) (map[string][]string, bool) {
		l, ok := lists[p+"@"+rev]
		return l, ok
	}
	if want := applyGitopsReach(commits, f); len(want) != 0 {
		t.Fatalf("every list is read: %+v", want)
	}
	for _, i := range []int{0, 1} {
		if !commits[i].AppliedAt.Equal(first.At) || commits[i].ApplyRun != first.Run {
			t.Fatalf("%s: applied by the first apply planned after it, got %v %q", commits[i].SHA, commits[i].AppliedAt, commits[i].ApplyRun)
		}
	}
	if !commits[2].AppliedAt.IsZero() || !commits[3].AppliedAt.IsZero() {
		t.Fatalf("c3 (a file no apply covers) and c4 (not in the plan) stay not live: %v %v", commits[2].AppliedAt, commits[3].AppliedAt)
	}
	if !commits[4].AppliedAt.Equal(dir.At) {
		t.Fatalf("c5 under an applied directory: %v", commits[4].AppliedAt)
	}

	// A rollback planned from a commit without c1: the newest apply's list
	// lacks it, so it is not live (negative control of the list).
	back := ManifestApply{Path: pipe, Rev: "p0", PlanAt: t0.Add(4 * time.Hour), At: t0.Add(4 * time.Hour), Run: "apply-plan-p0-d"}
	lists[pipe+"@p0"] = map[string][]string{}
	rolled := []Commit{{Repo: "bifrost-trade-infra", SHA: "c1", At: t0, Landed: true}}
	f.applies = []ManifestApply{first, later, back}
	applyGitopsReach(rolled, f)
	if !rolled[0].AppliedAt.IsZero() {
		t.Fatalf("rolled back: not live, got %v", rolled[0].AppliedAt)
	}

	// Before the list is read: one read asked for, the commit reads unknown
	// (not "not on PROD").
	fresh := []Commit{{Repo: "bifrost-trade-infra", SHA: "c1", At: t0, Landed: true}}
	f.applies = []ManifestApply{first}
	f.appliedUnder = func(string, string) (map[string][]string, bool) { return nil, false }
	want := applyGitopsReach(fresh, f)
	if len(want) != 1 || want[0].kind != "applypath" || want[0].sha != pipe || want[0].newer != "p1" || !fresh[0].ReachUnknown || !fresh[0].AppliedAt.IsZero() {
		t.Fatalf("one applied-path list asked for, the commit unread: %+v %+v", want, fresh[0])
	}
}

// 2026-12-09: market-data's k8s/base was applied at its own commit c6be3fb1;
// infra's list at that commit was never read, so 1698 infra commits read
// unread and the ledger's percentages were null for hours (5-approvals/I56).
// An apply of another repository asks no list; one whose commit the lineage
// does not have, or has in infra, still does.
func TestGitopsReachLeavesOutAnotherRepositorysApply(t *testing.T) {
	commits := []Commit{
		{Repo: "bifrost-platform-plugin-market-data", SHA: "c6be3fb190472a0e", Landed: true},
		{Repo: reachInfraRepo, SHA: "aaaa1111ffff", Landed: true},
		{Repo: "bifrost-platform", SHA: "aaaa1111eeee", Landed: true},
	}
	applies := []ManifestApply{{Path: "k8s/base", Rev: "c6be3fb1"}, {Path: "k8s/x", Rev: "aaaa1111"}, {Path: "k8s/y", Rev: "bbbb2222"}}
	got := infraApplies(commits, applies)
	if len(got) != 2 || got[0].Path != "k8s/x" || got[1].Path != "k8s/y" {
		t.Fatalf("infra's applies: %+v", got)
	}
}

// 2026-12-09: each platform release emptied the reach's caches and 148 pairs
// were asked 20 a pass, so the project's percentages were null for minutes
// after every one (5-approvals/I57). One read of the history PROD's commit
// has answers every commit of a repository; a list cut short answers only
// what it holds, and the rest are asked pair by pair (negative control).
func TestGitopsReachReadsAHistoryOnce(t *testing.T) {
	for _, complete := range []bool{true, false} {
		var lists, pairs int
		g := NewGitopsReach(func(context.Context) []SyncedApp { return nil },
			func(_ context.Context, repo, rev, path string, _ time.Time) (map[string][]string, bool, error) {
				if repo != "bifrost-research" || rev != "head" || path != "" {
					t.Errorf("read %s %s %q", repo, rev, path)
				}
				lists++
				return map[string][]string{"head": nil, "a0": nil, "a1": nil}, complete, nil
			},
			func(context.Context, string, string, string) (bool, error) { pairs++; return false, nil })
		at := time.Now().UTC()
		g.Running(func(context.Context, string) (ProdRunning, error) {
			return ProdRunning{Commit: "head", At: at, Known: true}, nil
		})
		read := func() []Commit {
			c := []Commit{}
			for _, s := range []string{"a0", "a1", "b0", "b1"} {
				c = append(c, Commit{Repo: "bifrost-research", SHA: s, At: at.Add(-time.Hour), Landed: true})
			}
			g.last.Store(0)
			g.Apply(context.Background(), c)
			for g.busy.Load() {
				time.Sleep(time.Millisecond)
			}
			return c
		}
		read() // asks what PROD runs
		read() // asks the history
		c := read()
		wantPairs := 2
		if complete {
			wantPairs = 0
		}
		if lists != 1 || pairs != wantPairs {
			t.Fatalf("complete %v: lists %d pairs %d", complete, lists, pairs)
		}
		for i, x := range c {
			if x.ReachUnknown || x.ProdAt.IsZero() != (i >= 2) {
				t.Fatalf("complete %v: %+v", complete, x)
			}
		}
	}
}

// 事故 2026-12-09, 11-station/I93: what PROD runs of research and
// market-data has no start time, and the time of each read stood in for it, so
// the item read delivered when market-data was read after research and not
// delivered the other way round (80 or 81 of the line's items). Without a
// start time a commit is live at its own time and the running commit is no
// release that passes a later commit over. Positive control: a known start
// time still is.
func TestPinnedReposWithoutAStartTime(t *testing.T) {
	t0 := time.Date(2026, 12, 8, 1, 0, 0, 0, time.UTC)
	read := func(start time.Time) ([]Commit, bool) {
		commits := []Commit{
			{Repo: "bifrost-platform-plugin-market-data", SHA: "m1", Work: []string{"W"}, At: t0, Landed: true},
			{Repo: "bifrost-research", SHA: "r2", Work: []string{"W"}, At: t0.Add(time.Second), Landed: true},
			{Repo: "bifrost-research", SHA: "r1", At: t0.Add(-time.Hour), Landed: true},
		}
		facts := reachFake{anc: map[string]bool{"bifrost-research@r2@r1": false}}.facts(nil)
		facts.prodRuns = func(repo string) (ProdRunning, bool) {
			if repo == "bifrost-research" {
				return ProdRunning{Commit: "r1", At: start, Known: true}, true
			}
			at := start
			if !at.IsZero() {
				at = at.Add(time.Minute)
			}
			return ProdRunning{Commit: "m1", At: at, Known: true}, true
		}
		applyGitopsReach(commits, facts)
		vs := []Version{{Entry: Entry{ID: "l/I1", Kind: KindItem, Work: []string{"W"}}, At: t0.Add(time.Minute)}}
		_, ok := firstDelivered(vs, commits[:2], releasesOf(commits))
		return commits, ok
	}
	commits, delivered := read(time.Time{})
	if !commits[0].ProdAt.Equal(t0) || !commits[1].ProdAt.IsZero() || delivered {
		t.Fatalf("no start time: market-data at %v, research at %v, delivered %v", commits[0].ProdAt, commits[1].ProdAt, delivered)
	}
	if _, delivered := read(t0.Add(time.Hour)); !delivered {
		t.Fatal("a release after the commit that did not carry it passes it over")
	}
}
