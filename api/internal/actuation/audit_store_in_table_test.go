package actuation

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// TD-602: once the table takes the records, the document is no longer
// rewritten on every record (it stood at 454 KB on PROD, 12-02) and keeps
// what came before the table. The control: with the database not connected
// the document is written as before, so no record goes unkept.
func TestAuditDocumentStopsWhileTheTableStores(t *testing.T) {
	path := filepath.Join(t.TempDir(), "audit.json")
	l := NewAuditLog(path)
	l.RecordDirect("tester", RoleAdmin, "before-table", "t", "ok", "")

	connected := false
	l.StoreInTable(func() bool { return connected })
	l.RecordDirect("tester", RoleAdmin, "db-down", "t", "ok", "")
	if n := docLen(t, path); n != 2 {
		t.Fatalf("database not connected: document holds %d records, want 2", n)
	}

	connected = true
	l.RecordDirect("tester", RoleAdmin, "in-table", "t", "ok", "")
	if n := docLen(t, path); n != 2 {
		t.Fatalf("table storing: document holds %d records, want it left at 2", n)
	}
	if len(l.records) != 3 {
		t.Fatalf("in memory: %d records, want 3", len(l.records))
	}
}

func docLen(t *testing.T, path string) int {
	t.Helper()
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var rs []AuditRecord
	if err := json.Unmarshal(data, &rs); err != nil {
		t.Fatal(err)
	}
	return len(rs)
}
