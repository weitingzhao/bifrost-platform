package releasepolicy_test

import (
	"strings"
	"testing"
	"time"

	"github.com/weitingzhao/bifrost-platform/api/internal/releasepolicy/rptest"
)

// #867 (2026-12-03): a research release waited for the Owner because a pin
// commit changed only the image tag of k8s/jobs/ddl-apply.yaml, and because
// infra's byte-for-byte copies of the actuation policy changed. A signed path
// entry can now say which line changes are no hit (lines_ignored) and which
// files of an entry are copies of which source (mirrors); everything else still hits.
func TestSignedPathEntriesExemptTagBumpsAndExactMirrors(t *testing.T) {
	oldSHA, newSHA := rptest.SHA("old"), rptest.SHA("new")
	job := "k8s/jobs/ddl-apply.yaml"
	copyPath := "k8s/policy-copy.yaml"
	signed := func(f *fixture, exemptions bool) {
		f.signPolicy(t, f.key, rptest.PolicyTextWith("rp-exempt", now.Add(-time.Hour), 90, func(doc map[string]any) {
			ddl := []map[string]any{{"repo": "repo-app", "paths": []string{job}}}
			anchor := []map[string]any{{"repo": "repo-app", "paths": []string{copyPath}}}
			if exemptions {
				ddl[0]["lines_ignored"] = []string{`^\s*image:\s*\S+$`}
				anchor[0]["mirrors"] = []map[string]any{{"path": copyPath, "of": map[string]any{"repo": "repo-lib", "path": "config/policy.yaml"}}}
			}
			paths := doc["paths"].(map[string]any)
			paths["no_ddl"] = ddl
			paths["no_trust_anchor_change"] = anchor
		}, pipeline))
	}
	world := func(t *testing.T, exemptions bool, jobAfter, copyAfter string) *fixture {
		f := newFixture(t)
		signed(f, exemptions)
		f.facts.Files["repo-app"] = []string{job, copyPath}
		f.facts.Heads["repo-lib"] = rptest.SHA("lib-head")
		f.facts.Text = map[string]string{
			"repo-app@" + oldSHA + ":" + job:                             "kind: Job\n      image: reg/research:0.205.0\n      args: [apply]\n",
			"repo-app@" + newSHA + ":" + job:                             jobAfter,
			"repo-app@" + newSHA + ":" + copyPath:                        copyAfter,
			"repo-lib@" + rptest.SHA("lib-head") + ":config/policy.yaml": "rule: a\n",
		}
		return f
	}
	bumped := "kind: Job\n      image: reg/research:0.205.1\n      args: [apply]\n"
	rewritten := "kind: Job\n      image: reg/research:0.205.1\n      args: [apply, --drop]\n"

	t.Run("tag bump and exact copy: covered, each named", func(t *testing.T) {
		d := world(t, true, bumped, "rule: a\n").decide(nil)
		wantAuto(t, d)
		got := strings.Join(d.Exempted, ",")
		if !strings.Contains(got, "repo-app:"+job+" (lines_ignored)") || !strings.Contains(got, "repo-app:"+copyPath+" (mirror of repo-lib:config/policy.yaml)") {
			t.Fatalf("exempted = %q", got)
		}
	})
	t.Run("another line of the job changes: still no_ddl", func(t *testing.T) {
		wantWait(t, world(t, true, rewritten, "rule: a\n").decide(nil), "ddl-apply.yaml")
	})
	t.Run("the copy differs from its source: still a trust-anchor change", func(t *testing.T) {
		wantWait(t, world(t, true, bumped, "rule: b\n").decide(nil), "no_trust_anchor_change")
	})
	t.Run("another entry without exemptions names the copy: still a hit", func(t *testing.T) {
		f := world(t, true, bumped, "rule: a\n")
		f.signPolicy(t, f.key, rptest.PolicyTextWith("rp-exempt-2", now.Add(-time.Hour), 90, func(doc map[string]any) {
			paths := doc["paths"].(map[string]any)
			paths["no_ddl"] = []map[string]any{{"repo": "repo-app", "paths": []string{job}, "lines_ignored": []string{`^\s*image:\s*\S+$`}}}
			paths["no_trust_anchor_change"] = []map[string]any{
				{"repo": "repo-app", "paths": []string{"k8s/**"}},
				{"repo": "repo-app", "paths": []string{copyPath}, "mirrors": []map[string]any{{"path": copyPath, "of": map[string]any{"repo": "repo-lib", "path": "config/policy.yaml"}}}},
			}
		}, pipeline))
		wantWait(t, f.decide(nil), "no_trust_anchor_change")
	})
	t.Run("the wider entry lists the copy among its mirrors: covered", func(t *testing.T) {
		f := world(t, true, bumped, "rule: a\n")
		f.signPolicy(t, f.key, rptest.PolicyTextWith("rp-exempt-3", now.Add(-time.Hour), 90, func(doc map[string]any) {
			paths := doc["paths"].(map[string]any)
			paths["no_ddl"] = []map[string]any{{"repo": "repo-app", "paths": []string{job}, "lines_ignored": []string{`^\s*image:\s*\S+$`}}}
			paths["no_trust_anchor_change"] = []map[string]any{
				{"repo": "repo-app", "paths": []string{"k8s/policy-*", "k8s/anchors/**"}, "mirrors": []map[string]any{{"path": copyPath, "of": map[string]any{"repo": "repo-lib", "path": "config/policy.yaml"}}}},
			}
		}, pipeline))
		wantAuto(t, f.decide(nil))
	})
	t.Run("a policy without the fields: every change hits, as before", func(t *testing.T) {
		wantWait(t, world(t, false, bumped, "rule: a\n").decide(nil), "ddl-apply.yaml")
	})
}
