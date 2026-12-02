package releasepolicy_test

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy"
	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy/rptest"
)

const includedNS = "platform-prod"

// includeTwo is an include_objects naming a CronJob and a ConfigMap of a
// namespace the section does not list.
func includeTwo(doc map[string]any) {
	doc["apply"].(map[string]any)["include_objects"] = []map[string]string{
		{"namespace": includedNS, "kind": "CronJob", "name": "checkup"},
		{"namespace": includedNS, "kind": "ConfigMap", "name": "checkup"},
	}
}

// newIncludedFixture: the apply fixture with includeTwo, and one plan of the
// two included objects, both applied before.
func newIncludedFixture(t *testing.T, edit func(doc map[string]any)) *applyFixture {
	t.Helper()
	f := newApplyFixture(t, func(doc map[string]any) {
		includeTwo(doc)
		if edit != nil {
			edit(doc)
		}
	})
	f.editPlan(func(p *releasepolicy.ApplyPlan) {
		p.Path = "k8s/monitoring/checkup"
		p.Objects = []releasepolicy.ApplyObject{
			{Namespace: includedNS, Kind: "ConfigMap", Name: "checkup", Ownership: "ssa"},
			{Namespace: includedNS, Kind: "CronJob", Name: "checkup", Ownership: "ssa"},
		}
	})
	f.live.Objects[includedNS+"/ConfigMap/checkup"] = applied
	f.live.Objects[includedNS+"/CronJob/checkup"] = applied
	return f
}

// 决定 2026-12-01: an object outside the section's namespaces and kinds is
// covered when include_objects names it, and only that object (cards #835
// and #841 waited on a CronJob and a ConfigMap of a namespace the section
// cannot list whole). This is the positive control of
// TestIncludedObjectWithOneThingWrongWaits.
func TestIncludedObjectIsCovered(t *testing.T) {
	d := newIncludedFixture(t, nil).apply()
	wantAuto(t, d)
	if got, want := d.ClauseText(), "signature,unexpired,not_frozen,plan_passed,apply_namespaces,apply_kinds,apply_include_objects,apply_objects,apply_paths,previous_generation"; got != want {
		t.Fatalf("clauses = %s, want %s", got, want)
	}
	// Beside an object the namespaces and kinds place: covered, and the
	// include clause still says an include placed one of them.
	f := newIncludedFixture(t, nil)
	f.editPlan(func(p *releasepolicy.ApplyPlan) {
		p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: "cicd", Kind: "Pipeline", Name: "ci", Ownership: "ssa"})
	})
	wantAuto(t, f.apply())
	// A plan of listed objects only does not name the include clause
	// (TestApplyOfAPreviousGenerationIsCovered pins those clauses).
	// Without include_objects the same plan waits.
	g := newIncludedFixture(t, func(doc map[string]any) { delete(doc["apply"].(map[string]any), "include_objects") })
	wantWait(t, g.apply(), "outside the policy's apply namespaces and kinds: "+includedNS+"/ConfigMap/checkup, "+includedNS+"/CronJob/checkup")
}

// 决定 2026-12-01: include_objects opens one object, never its namespace or
// kind, and takes nothing off the other conditions. Each case is the covered
// apply of TestIncludedObjectIsCovered with one thing wrong.
func TestIncludedObjectWithOneThingWrongWaits(t *testing.T) {
	ns := includedNS
	cases := map[string]struct {
		policy func(doc map[string]any)
		plan   func(p *releasepolicy.ApplyPlan)
		world  func(f *applyFixture)
		want   string
	}{
		"the same kind and namespace, another name": {plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: ns, Kind: "CronJob", Name: "other", Ownership: "ssa"})
		}, world: func(f *applyFixture) { f.live.Objects[ns+"/CronJob/other"] = applied },
			want: "outside the policy's apply namespaces and kinds: " + ns + "/CronJob/other"},
		"the same name and namespace, another kind": {plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: ns, Kind: "Secret", Name: "checkup", Ownership: "ssa"})
		}, world: func(f *applyFixture) { f.live.Objects[ns+"/Secret/checkup"] = applied },
			want: "outside the policy's apply namespaces and kinds: " + ns + "/Secret/checkup"},
		"the same kind and name, another namespace": {plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects[1].Namespace = "platform-stg"
		}, world: func(f *applyFixture) { f.live.Objects["platform-stg/CronJob/checkup"] = applied },
			want: "outside the policy's apply namespaces and kinds: platform-stg/CronJob/checkup"},
		"a Deployment of the included namespace": {plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: ns, Kind: "Deployment", Name: "platform-api", Ownership: "ssa"})
		}, world: func(f *applyFixture) { f.live.Objects[ns+"/Deployment/platform-api"] = applied },
			want: "outside the policy's apply namespaces and kinds: " + ns + "/Deployment/platform-api"},
		"included, but the applier never applied it": {world: func(f *applyFixture) {
			f.live.Objects[ns+"/CronJob/checkup"] = []rptest.LiveManager{{Manager: "kubectl", Operation: "Apply"}}
		}, want: ns + "/CronJob/checkup (exists, but the-applier has not applied it)"},
		"included, but not in the cluster yet": {world: func(f *applyFixture) { delete(f.live.Objects, ns+"/CronJob/checkup") },
			want: ns + "/CronJob/checkup (does not exist in the cluster: a first creation)"},
		"included and excluded: exclude wins": {policy: func(doc map[string]any) {
			a := doc["apply"].(map[string]any)
			a["exclude_objects"] = append(a["exclude_objects"].([]string), "CronJob/checkup")
		}, want: "excluded by the policy whatever renders it: " + ns + "/CronJob/checkup"},
		"included, from an excluded path": {plan: func(p *releasepolicy.ApplyPlan) { p.Path = "k8s/cicd/release-policy/checkup.yaml" },
			want: "is excluded by the policy"},
		"included, ownership take-over": {plan: func(p *releasepolicy.ApplyPlan) { p.Objects[1].Ownership = "migrate" },
			want: `(ownership "migrate")`},
		// A cluster-scoped object has no namespace; an entry without one
		// does not reach it.
		"an entry with an empty field matches nothing": {policy: func(doc map[string]any) {
			a := doc["apply"].(map[string]any)
			a["include_objects"] = append(a["include_objects"].([]map[string]string), map[string]string{"namespace": "", "kind": "ClusterRole", "name": "runner"})
		}, plan: func(p *releasepolicy.ApplyPlan) {
			p.Objects = append(p.Objects, releasepolicy.ApplyObject{Namespace: "", Kind: "ClusterRole", Name: "runner", Ownership: "ssa"})
		}, world: func(f *applyFixture) { f.live.Objects["/ClusterRole/runner"] = applied },
			want: "outside the policy's apply namespaces and kinds: /ClusterRole/runner"},
		"the section names no field manager": {policy: func(doc map[string]any) {
			delete(doc["apply"].(map[string]any), "field_manager")
		}, want: "names no field_manager, so it covers nothing"},
	}
	for name, tc := range cases {
		t.Run(name, func(t *testing.T) {
			f := newIncludedFixture(t, tc.policy)
			if tc.plan != nil {
				f.editPlan(tc.plan)
			}
			if tc.world != nil {
				tc.world(f)
			}
			wantWait(t, f.apply(), tc.want)
		})
	}
}
