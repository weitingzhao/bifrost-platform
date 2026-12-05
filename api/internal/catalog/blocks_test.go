package catalog

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

// 2026-12-05, LANE-BLOCK-REGISTRY (ZONE-2 s2): the registry is read from main
// each round and served from what was kept; a product id brings its blocks,
// ask finds a block by the words one asks with.
func TestUIBlocksKeptAndNarrowed(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC) }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "ui-block", Sources: []string{"bifrost-platform:console/ui-blocks.json"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	const f = "console/ui-blocks.json"
	body := `{"layers":{"ledger":{"source":"api/internal/ledger","parents":{"line":null,"goal":"line"}}},
	"products":[{"id":"ci","name":"CI","answers":"How CI is doing","ask":["CI 怎么样"],"url":"#brief","owner":"verification","blocks":["ci-trend"]}],
	"blocks":[{"id":"ci-trend","product":"ci","kind":"block","name":"By day","answers":"Whether it went bad lately","ask":["过去几天的对比"],"url":"#brief?part=trend","owner":"verification","reads":[]},
	{"id":"plan-goal","product":"plan","kind":"block","name":"Goal","answers":"What the line is for","ask":["目标是什么"],"url":"#brief?part=goal","owner":"ui","reads":[],"shows":"ledger.goal","within":"plan-top"}]}`
	tree := Tree{Commit: "c1", Files: []string{f}, Read: func(p string) ([]byte, bool, error) { return []byte(body), p == f, nil }}

	s.keepUIBlocks("other-repo", tree)
	if _, ok := s.UIBlocks(); ok {
		t.Fatal("kept from a repository the index does not name")
	}
	s.keepUIBlocks("bifrost-platform", tree)
	k, ok := s.UIBlocks()
	if !ok || k.Commit != "c1" || len(k.Blocks) != 2 || len(k.Products) != 1 {
		t.Fatalf("kept %+v", k)
	}

	// 2026-12-05, LANE-BLOCK-REGISTRY: shows, within and the layers table are served as the file has them.
	if g := k.Blocks[1]; g.Shows != "ledger.goal" || g.Within == nil || *g.Within != "plan-top" || k.Blocks[0].Within != nil {
		t.Errorf("shows/within %+v %+v", g, k.Blocks[0])
	}
	if l := k.Layers["ledger"]; l.Parents["line"] != nil || l.Parents["goal"] == nil || *l.Parents["goal"] != "line" {
		t.Errorf("layers %+v", k.Layers)
	}

	get := func(q string) UIBlocks {
		w := httptest.NewRecorder()
		UIBlocksRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/catalog/ui-blocks"+q, nil))
		var out UIBlocks
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}
	if got := get("?id=ci"); len(got.Products) != 1 || len(got.Blocks) != 1 || got.Blocks[0].ID != "ci-trend" {
		t.Errorf("id=ci %+v", got)
	}
	if got := get("?ask=对比"); len(got.Blocks) != 1 || got.Blocks[0].ID != "ci-trend" {
		t.Errorf("ask %+v", got)
	}
	if got := get(""); len(got.Blocks) != 2 {
		t.Errorf("whole %+v", got)
	}

	gone := Tree{Commit: "c2", Read: func(string) ([]byte, bool, error) { return nil, false, nil }}
	s.keepUIBlocks("bifrost-platform", gone)
	if k, _ := s.UIBlocks(); k.Error != "not on main" || len(k.Blocks) != 0 {
		t.Errorf("gone %+v", k)
	}
}
