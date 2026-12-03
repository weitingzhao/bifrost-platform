package catalog

import (
	"encoding/json"
	"testing"
	"time"
)

// 2026-12-03 (the evaluation line's wall_blocks v5): a failed delivery's
// tasks are block records of kind deliver_failed, labelled
// <pipeline>/<task>; a delivery pipeline's wall names its label so. The
// control is a kind no record has, still invalid.
func TestBlocksAsTakesDeliverFailed(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "wall", Sources: []string{"infra:k8s/"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	repos, _ := json.Marshal([]string{"infra"})
	_ = s.kept().Write(keptRepos, repos)
	const f = "k8s/cicd/tekton/pipeline.yaml"
	body := "# wall: tekton.x law: LAW-17 二 blocks_as: deliver_failed:bifrost-deliver-platform-prod/agentrt-schema, delivered_failed:y\nkind: Pipeline\n"
	tree := Tree{Commit: "c1", Files: []string{f}, Read: func(p string) ([]byte, bool, error) { return []byte(body), p == f, nil }}
	s.keepWalls("infra", tree, time.Date(2026, 12, 3, 0, 0, 0, 0, time.UTC))
	w, _ := s.walls(map[string]bool{"LAW-17": true})
	if w.BlocksAs["deliver_failed:bifrost-deliver-platform-prod/agentrt-schema"] != "tekton.x" {
		t.Errorf("blocks_as %v", w.BlocksAs)
	}
	if len(w.BlocksAsInvalid) != 1 {
		t.Errorf("invalid %v, want delivered_failed:y", w.BlocksAsInvalid)
	}
}
