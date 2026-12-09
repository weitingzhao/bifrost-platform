package catalog

import (
	"encoding/json"
	"slices"
	"testing"
)

// Test source: the structure standard's S12 (m_01M9BPK5F6) and m_01M9DYPAAA
// (a table registered to a domain that does not write it).
func TestSQLTables(t *testing.T) {
	r, w := SQLTables([]byte("// SELECT 1 FROM agentrt.evidence\nq := `SELECT e.x FROM agentrt.event e\n JOIN\n agentrt.actor a`\n" +
		"d := `DELETE FROM agentrt.message`; i := `insert into agentrt.control (x)`; u := `UPDATE agentrt.mission SET`; z := `SELECT FOR UPDATE`"))
	if !slices.Equal(r, []string{"actor", "event"}) || !slices.Equal(w, []string{"control", "message", "mission"}) {
		t.Fatalf("reads %v writes %v", r, w)
	}
}

func TestTableUsesAreAnotherDomainsProductionSQL(t *testing.T) {
	rows := json.RawMessage(`{"agentrt/event":{"domains":["foundation"]},"agentrt/message":{"domains":["coordination"]}}`)
	u := &Uses{Packages: []GoPackage{
		{Dir: "eventlog", Domain: "foundation", TableReads: []string{"event"}, TableWrites: []string{"event"}},
		{Dir: "coord", Domain: "coordination", TableReads: []string{"event", "message", "unknown"}, TableWrites: []string{"message"}},
		{Dir: "plan", Domain: "plan", TableWrites: []string{"message"}, TestImports: []string{"kit"}},
		{Dir: "kit", Domain: "audit", TableWrites: []string{"event"}},
	}}
	out, pairs, ok := tableUses(u, rows, nil)
	if !ok || pairs != 4 || len(out) != 2 {
		t.Fatalf("%v %d %+v", ok, pairs, out)
	}
	if a := out[0]; a.Domain != "coordination" || a.Table != "agentrt.event" || a.Owner != "foundation" || len(a.Reads) != 1 || len(a.Writes) != 0 {
		t.Errorf("read: %+v", a)
	}
	if b := out[1]; b.Domain != "plan" || len(b.Writes) != 1 {
		t.Errorf("write: %+v", b)
	}
	row := tableUseRow(&Capabilities{TableUses: out, tablePairs: pairs})
	if *row.Value != 2 || *row.Of != 4 || row.Why != "1 of them write: plan writes agentrt.message (coordination)" {
		t.Errorf("S12: %+v", row)
	}
	// a versioned read shape of the table's own domain opens its reads, no
	// other domain's does, and no write (m_01M9E23FX9)
	var d, other capDomain
	if err := json.Unmarshal([]byte(`{"id":"foundation","contracts":{"shared_storage":[{"table":"agentrt.event","read_shape_version":1}]}}`), &d); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(`{"id":"plan","contracts":{"shared_storage":[{"table":"agentrt.event","read_shape_version":1},{"table":"agentrt.message","read_shape_version":1}]}}`), &other); err != nil {
		t.Fatal(err)
	}
	if got, n, _ := tableUses(u, rows, openReads([]capDomain{d})); len(got) != 1 || got[0].Domain != "plan" || n != 4 {
		t.Errorf("opened by its owner: %d %+v", n, got)
	}
	if got, _, _ := tableUses(u, rows, openReads([]capDomain{other})); len(got) != 2 {
		t.Errorf("only the owner opens it: %+v", got)
	}
	if _, _, ok := tableUses(&Uses{Packages: []GoPackage{{Dir: "x", Domain: "plan"}}}, rows, nil); ok {
		t.Error("no SQL read at all is unknown, not 0")
	}
}

func TestBoundaryLightSaysUnregisteredImports(t *testing.T) {
	b := map[string]Light{"assembly": {Value: Good, Why: "w"}, "plan": {Value: Good, Why: "w"}}
	noteUnregistered(b, []Reference{{From: "assembly", To: "ui", Unregistered: 2}, {From: "plan", To: "ui"}})
	if l := b["assembly"]; l.Value != Good || l.Why != "w; unregistered assembly -> ui (2)" || b["plan"].Why != "w" {
		t.Fatalf("%+v", b)
	}
}
