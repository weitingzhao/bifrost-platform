package catalog

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

// ISSUE-114 (2026-12-05): a Console search box finds domains, contract
// entries, pages and blocks through one map read. The control: a word
// nothing holds finds nothing.
func TestSearchFindsDomainsContractsAndPages(t *testing.T) {
	s := &Scanner{Kept: memKept{}}
	rows, _ := json.Marshal(keptRows{Repo: "r", Commit: "c", Domains: []byte(`[
  {"id":"verification","name":"Verification","about":"merge and CI","tasks":[{"task":"rerun CI","use":["start_pipeline_run"]}],
   "contracts":{"request_response":[{"method":"GET","path":"/api/v1/units/plan","handler":"x.Plan"}],
                "events":[{"type":"ci.run.finished","version":1}],
                "commands":[{"kind":"mcp_tool","name":"get_unit_runs"}],
                "measured_at":"abc"}},
  {"id":"plan","name":"Plan"}]`)})
	_ = s.kept().Write(keptWorkloads, rows)
	blocks, _ := json.Marshal(UIBlocks{Products: []UIProduct{{ID: "ci-page", Name: "CI", Answers: "is CI green", URL: "#ci", Owner: "verification"}},
		Blocks: []UIBlock{{ID: "ci-runs", Name: "Runs", Answers: "which runs failed", URL: "#ci?b=runs", Owner: "verification"}}})
	_ = s.kept().Write(keptUIBlocks, blocks)

	r := s.Search("plan", 50)
	if r.Total != 2 || r.Hits[0].Kind != "domain" || r.Hits[0].ID != "plan" || r.Hits[1].ID != "GET /api/v1/units/plan" {
		t.Fatalf("plan: %+v", r)
	}
	if r := s.Search("runs failed", 50); r.Total != 1 || r.Hits[0].URL != "#ci?b=runs" {
		t.Fatalf("block: %+v", r)
	}
	if r := s.Search("ci.run", 50); r.Total != 1 || r.Hits[0].Kind != "events" || r.Hits[0].Domain != "verification" {
		t.Fatalf("event: %+v", r)
	}
	if r := s.Search("", 3); r.Total != 8 || len(r.Hits) != 3 || !strings.Contains(r.Note, "seat roster") {
		t.Fatalf("whole index: total=%d hits=%d note=%q", r.Total, len(r.Hits), r.Note)
	}
	if r := s.Search("payroll", 50); r.Total != 0 || r.Hits == nil {
		t.Fatalf("control: %+v", r)
	}
	w := httptest.NewRecorder()
	SearchRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/search?q=rerun", nil))
	if w.Code != 200 || !strings.Contains(w.Body.String(), "start_pipeline_run") {
		t.Fatalf("%d %s", w.Code, w.Body)
	}
	w = httptest.NewRecorder()
	SearchRoute{Scanner: s}.ServeHTTP(w, httptest.NewRequest("GET", "/catalog/search?limit=0", nil))
	if w.Code != 400 {
		t.Fatalf("limit 0: %d", w.Code)
	}
}
