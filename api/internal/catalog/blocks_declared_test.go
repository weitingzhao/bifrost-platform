package catalog

import (
	"encoding/json"
	"strings"
	"testing"
	"time"
)

// 2026-12-05, map line's answer to m_01M93NQ3 (ZONE-2 s2 one): whether every
// block the Console declares is registered, and every registered block
// declared, is the map's reconciliation of class ui-block, not a count of the
// scan script's; a round re-reads only the files whose blob moved.
func TestUIBlocksDeclaredReconciled(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC) }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "ui-block", Sources: []string{"bifrost-platform:lobby/ui-blocks.json"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	if c := s.uiChecks(); c[0].Measured || c[1].Measured {
		t.Fatalf("measured before a scan: %+v", c)
	}

	reg := `{"products":[{"id":"plan","blocks":["plan-goal","plan-rounds"]},{"id":"ci","blocks":["ci-trend"]},{"id":"scene","blocks":["scene-gone"]}],
	"blocks":[{"id":"plan-goal"},{"id":"plan-rounds"},{"id":"ci-trend"}]}`
	files := map[string]string{
		"lobby/ui-blocks.json":                  reg,
		"console/src/pages/plan/Plan.tsx":       "const B = defineBlocks('plan-goal', 'plan-rounds', 'plan-extra')",
		"console/src/pages/plan/__tests__/x.ts": "defineBlocks('test-only')",
		"console/src/lib/none.ts":               "export const x = 1",
		"lobby/src/plan.ts":                     "defineBlocks('plan-goal')",
		"bifrost-other/src/elsewhere.ts":        "defineBlocks('elsewhere')",
	}
	blobs := map[string]string{}
	for f := range files {
		blobs[f] = "b1"
	}
	reads := map[string]int{}
	tree := func(commit string) Tree {
		var list []string
		for f := range files {
			list = append(list, f)
		}
		return Tree{Commit: commit, Files: list,
			Read: func(p string) ([]byte, bool, error) { reads[p]++; v, ok := files[p]; return []byte(v), ok, nil },
			Blob: func(p string) string { return blobs[p] }}
	}
	s.keepUIBlocks("bifrost-platform", tree("c1"))
	s.keepUIDeclared("bifrost-platform", tree("c1"))
	c := s.uiChecks()
	b, p := c[0], c[1]
	if !b.Measured || b.Registered != 3 || b.Live != 3 || strings.Join(b.NotRegistered, ",") != "plan-extra (console/src/pages/plan/Plan.tsx)" || strings.Join(b.NotLive, ",") != "ci-trend" {
		t.Errorf("ui-block %+v", b)
	}
	if !p.Measured || p.Registered != 3 || p.Live != 1 || strings.Join(p.NotLive, ",") != "ci,scene" || strings.Join(p.Problems, ",") != "scene: block scene-gone is not registered" {
		t.Errorf("ui-product %+v", p)
	}

	// The next round with the same blobs reads no declaration file again; a moved blob is read again.
	s.keepUIDeclared("bifrost-platform", tree("c2"))
	if reads["console/src/pages/plan/Plan.tsx"] != 1 {
		t.Errorf("an unmoved file read again: %v", reads)
	}
	files["console/src/pages/plan/Plan.tsx"], blobs["console/src/pages/plan/Plan.tsx"] = "defineBlocks('plan-goal', 'plan-rounds')", "b2"
	s.keepUIDeclared("bifrost-platform", tree("c3"))
	if b := s.uiChecks()[0]; reads["console/src/pages/plan/Plan.tsx"] != 2 || len(b.NotRegistered) != 0 {
		t.Errorf("a moved file not read again: %v %+v", reads, b)
	}

	// Another repository's tree keeps nothing.
	s.keepUIDeclared("bifrost-other", tree("c4"))
	if reads["bifrost-other/src/elsewhere.ts"] != 0 {
		t.Errorf("read another repository's files")
	}
}
