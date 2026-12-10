package catalog

import (
	"encoding/json"
	"fmt"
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
	{"id":"plan-goal","product":"plan","kind":"block","name":"Goal","answers":"What the line is for","ask":["目标是什么"],"url":"#brief?part=goal","owner":"ui","reads":[],"shows":"ledger.goal","within":"plan-top"}],
	"routes_no_block":[{"route":"/api/v1/x/{id}","line":"1-plan","why":"fetched by id"}]}`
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
	// The routes that need no block are kept for the capabilities and left out
	// of the registry read (m_01M9H4B6TC).
	if r := k.RoutesNoBlock; len(r) != 1 || r[0] != (UIRouteNoBlock{Route: "/api/v1/x/{id}", Why: "fetched by id"}) {
		t.Errorf("routes_no_block %+v", r)
	}
	if got := get(""); len(got.Blocks) != 2 || got.RoutesNoBlock != nil {
		t.Errorf("whole %+v", got)
	}

	gone := Tree{Commit: "c2", Read: func(string) ([]byte, bool, error) { return nil, false, nil }}
	s.keepUIBlocks("bifrost-platform", gone)
	if k, _ := s.UIBlocks(); k.Error != "not on main" || len(k.Blocks) != 0 {
		t.Errorf("gone %+v", k)
	}
}

// 2026-12-05, task m_01M947C1CQ: blocks gained a summary form (the card) and the registry a preset plan; get_ui_blocks
// must serve both, a preset id bringing its blocks and a block id the presets it is in.
func TestUIBlocksSummaryAndPresets(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 5, 0, 0, 0, 0, time.UTC) }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "ui-block", Sources: []string{"bifrost-platform:console/ui-blocks.json"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	const f = "console/ui-blocks.json"
	body := `{"products":[],"presets":[{"id":"plan","name":"Plan","answers":"How far a plan is","url":"#brief?preset=plan&line=<line>","owner":"ui","blocks":["plan-items"]}],
	"blocks":[{"id":"plan-items","product":"plan","kind":"block","name":"Items","answers":"Every item once","ask":[],"url":"#brief?b=plan-items","owner":"ui","reads":[],
	"summary":{"main":"open of all","say":"by state","state":"watch","exceptions":"up to 3","reads":["/api/v1/agentrt/ledger/lines/<line>"],"chart":"columns","size":"list"}},
	{"id":"plan-goal","product":"plan","kind":"block","name":"Goal","answers":"What the line is for","ask":[],"url":"#brief?part=goal","owner":"ui","reads":[]}]}`
	s.keepUIBlocks("bifrost-platform", Tree{Commit: "c1", Files: []string{f}, Read: func(p string) ([]byte, bool, error) { return []byte(body), p == f, nil }})
	get := func(q string) UIBlocks {
		w := httptest.NewRecorder()
		UIBlocksRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/catalog/ui-blocks"+q, nil))
		var out UIBlocks
		_ = json.Unmarshal(w.Body.Bytes(), &out)
		return out
	}
	whole := get("")
	if len(whole.Presets) != 1 || whole.Blocks[0].Summary == nil || whole.Blocks[0].Summary.Size != "list" || whole.Blocks[1].Summary != nil {
		t.Fatalf("whole %+v", whole)
	}
	if got := get("?id=plan"); len(got.Presets) != 1 || len(got.Blocks) != 1 || got.Blocks[0].ID != "plan-items" {
		t.Errorf("id=plan %+v", got)
	}
	if got := get("?id=plan-items"); len(got.Presets) != 1 || len(got.Blocks) != 1 {
		t.Errorf("id=plan-items %+v", got)
	}
	if got := get("?id=plan-goal"); len(got.Presets) != 0 {
		t.Errorf("id=plan-goal brought presets %+v", got.Presets)
	}
}

// 2026-12-07, task m_01M99M6ZPK (widget standard, bifrost-ui 9ee8e6e): each block declares the widget families it can be
// drawn in; get_ui_blocks must serve them as the registry wrote them.
func TestUIBlocksServeFamilies(t *testing.T) {
	s := &Scanner{Kept: memKept{}, Now: func() time.Time { return time.Date(2026, 12, 7, 0, 0, 0, 0, time.UTC) }}
	ix, _ := json.Marshal(Index{Classes: []Class{{Class: "ui-block", Sources: []string{"bifrost-platform:console/ui-blocks.json"}, Check: CheckScanned}}})
	_ = s.kept().Write(keptIndex, ix)
	const f = "console/ui-blocks.json"
	body := `{"products":[],"blocks":[{"id":"plan-items","product":"plan","kind":"block","families":["S","L","XL"],"name":"Items","answers":"Every item once","ask":[],"url":"#brief?b=plan-items","owner":"ui","reads":[]}]}`
	s.keepUIBlocks("bifrost-platform", Tree{Commit: "c1", Files: []string{f}, Read: func(p string) ([]byte, bool, error) { return []byte(body), p == f, nil }})
	w := httptest.NewRecorder()
	UIBlocksRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/catalog/ui-blocks?id=plan-items", nil))
	var out UIBlocks
	_ = json.Unmarshal(w.Body.Bytes(), &out)
	if len(out.Blocks) != 1 || fmt.Sprint(out.Blocks[0].Families) != "[S L XL]" {
		t.Fatalf("families %+v", out.Blocks)
	}
}
