package releasepolicy_test

import (
	"strings"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy/rptest"
)

const pluginNS = "plugin-market-data"

// newUnchangedFixture: a plugin plan where only the Deployment include_objects
// names changes; the Namespace and NetworkPolicy around it and a cicd Pipeline
// whose field ownership is taken over render the same as the cluster's copy.
func newUnchangedFixture(t *testing.T, edit func(doc map[string]any)) *applyFixture {
	t.Helper()
	f := newApplyFixture(t, func(doc map[string]any) {
		a := doc["apply"].(map[string]any)
		a["ignore_unchanged"] = true
		a["include_objects"] = []map[string]string{{"namespace": pluginNS, "kind": "Deployment", "name": "market-data-api"}}
		if edit != nil {
			edit(doc)
		}
	})
	f.editPlan(func(p *releasepolicy.ApplyPlan) {
		p.Path = "k8s/base"
		p.Objects = []releasepolicy.ApplyObject{
			{Namespace: "", Kind: "Namespace", Name: pluginNS, Ownership: "ssa", Unchanged: true},
			{Namespace: pluginNS, Kind: "NetworkPolicy", Name: "default", Ownership: "ssa", Unchanged: true},
			{Namespace: pluginNS, Kind: "Deployment", Name: "market-data-api", Ownership: "ssa"},
			{Namespace: "cicd", Kind: "Pipeline", Name: "ci", Ownership: "migrate", Unchanged: true},
		}
	})
	f.live.Objects[pluginNS+"/Deployment/market-data-api"] = applied
	return f
}

// Cards #878 and #880 (2026-12-03): a plugin release that changed only its
// Deployments' image waited because the plan also lists the plugin's
// Namespace and NetworkPolicy; a take-over of field ownership with the same
// content waited on ownership "migrate". With ignore_unchanged an object the
// plan run's diff found unchanged is not judged. Positive control of
// TestUnchangedObjectsWithOneThingWrongWait.
func TestUnchangedObjectsAreNotJudged(t *testing.T) {
	d := newUnchangedFixture(t, nil).apply()
	wantAuto(t, d)
	if !strings.Contains(d.ClauseText(), "apply_unchanged") {
		t.Fatalf("clauses = %s, want apply_unchanged", d.ClauseText())
	}
}

func TestUnchangedObjectsWithOneThingWrongWait(t *testing.T) {
	cases := map[string]struct {
		policy func(doc map[string]any)
		plan   func(p *releasepolicy.ApplyPlan)
		want   string
	}{
		"policy without ignore_unchanged": {policy: func(doc map[string]any) {
			delete(doc["apply"].(map[string]any), "ignore_unchanged")
		}, want: "outside the policy's apply namespaces and kinds: /Namespace/" + pluginNS},
		"the NetworkPolicy changed": {plan: func(p *releasepolicy.ApplyPlan) { p.Objects[1].Unchanged = false },
			want: "outside the policy's apply namespaces and kinds: " + pluginNS + "/NetworkPolicy/default"},
		"an unchanged object the policy excludes": {policy: func(doc map[string]any) {
			a := doc["apply"].(map[string]any)
			a["exclude_objects"] = append(a["exclude_objects"].([]string), "Pipeline/ci")
		}, want: "excluded by the policy whatever renders it: cicd/Pipeline/ci"},
		"the take-over also changes content": {plan: func(p *releasepolicy.ApplyPlan) { p.Objects[3].Unchanged = false },
			want: `cicd/Pipeline/ci (ownership "migrate")`},
		"another Deployment of the plugin changed": {plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: pluginNS, Kind: "Deployment", Name: "polygon-worker", Ownership: "ssa"})
		}, want: "outside the policy's apply namespaces and kinds: " + pluginNS + "/Deployment/polygon-worker"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			f := newUnchangedFixture(t, c.policy)
			if c.plan != nil {
				f.editPlan(c.plan)
			}
			wantWait(t, f.apply(), c.want)
		})
	}
}

// Card #878 (2026-12-03): the plugin commit applied there had no ci run. With
// require_ci a plan is covered only when its commit's ci Succeeded; the
// positive control is the first assertion.
func TestApplyWithRequireCIReadsThePlansCommit(t *testing.T) {
	f := newUnchangedFixture(t, func(doc map[string]any) { doc["apply"].(map[string]any)["require_ci"] = true })
	f.facts.Green["repo-ops@"+rptest.SHA("ops")] = true
	d := f.apply()
	wantAuto(t, d)
	if !strings.Contains(d.ClauseText(), "apply_ci") {
		t.Fatalf("clauses = %s, want apply_ci", d.ClauseText())
	}
	g := newUnchangedFixture(t, func(doc map[string]any) { doc["apply"].(map[string]any)["require_ci"] = true })
	wantWait(t, g.apply(), "has no Succeeded ci run")
	// Without require_ci the same red commit is covered, as before.
	wantAuto(t, newUnchangedFixture(t, nil).apply())
}
