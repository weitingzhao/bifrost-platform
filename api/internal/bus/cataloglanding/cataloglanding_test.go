package cataloglanding

import (
	"encoding/json"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
	_ "github.com/weitingzhao/bifrost-platform/api/internal/bus/registry" // declares the body
	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
)

// 2026-12-01, the legislation and administration lines: the home of progress
// is the map's landing reading, and audit and metrics want each change of a
// clause's landing as an event to re-measure and compare. The body must pass
// the register's own check; the same landing read back from the ledger is no
// change (the control), a new place, a lost one, an exemption and a new rule
// each are.
func TestAChangeIsTheStateThePlacesOrTheRule(t *testing.T) {
	c := catalog.ClauseLanding{ID: "LAW-10.1", Kinds: map[string]int{"measure": 2}, Where: []string{"measure bifrost-platform:a.go:1", "measure bifrost-platform:b.go:2"}}
	body := Body(2, c)
	if body["state"] != StateLanded || body["places"] != 2 || body["subject"] != "LAW-10.1" {
		t.Fatalf("%v", body)
	}
	if err := eventlog.CheckBody(Type, body); err != nil {
		t.Fatalf("the register refuses the body: %v", err)
	}
	raw, _ := json.Marshal(body)
	var kept map[string]any
	if err := json.Unmarshal(raw, &kept); err != nil {
		t.Fatal(err)
	}
	if !Same(kept, body) {
		t.Error("the same landing read back must be no change")
	}
	if Same(nil, body) {
		t.Error("an empty stream must be a change")
	}
	moved := c
	moved.Where = []string{"measure bifrost-platform:a.go:1", "measure bifrost-platform:c.go:9"}
	gone := catalog.ClauseLanding{ID: c.ID}
	exempt := catalog.ClauseLanding{ID: c.ID, Exempt: true}
	for name, b := range map[string]map[string]any{"a place moved": Body(2, moved), "unlanded": Body(2, gone), "exempt": Body(2, exempt), "a new rule": Body(3, c)} {
		if Same(kept, b) {
			t.Errorf("%s must be a change", name)
		}
	}
	if Body(2, gone)["state"] != StateUnlanded || Body(2, exempt)["state"] != StateExempt {
		t.Error("states")
	}
	if err := eventlog.CheckBody(Type, Body(2, gone)); err != nil {
		t.Fatalf("an unlanded clause's body: %v", err)
	}
}
