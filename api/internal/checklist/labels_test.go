package checklist

import "testing"

// 2026-12-01, console survey: ItemSignal carried only item_id, so the console
// kept its own names, one with its threshold written in. Read-back signals
// carry the catalog's label; an id not in the catalog gets none.
// 2026-12-02: labels name what is checked, never the verdict ("No failing
// pods" read as a claim beside a degraded signal).
func TestReadBackSignalsCarryTheCatalogLabel(t *testing.T) {
	out := withLabels([]ItemSignal{{ItemID: "db-backup-fresh"}, {ItemID: "not-an-item"}})
	if out[0].Label != "CNPG backup" {
		t.Errorf("db-backup-fresh label = %q", out[0].Label)
	}
	if out[1].Label != "" {
		t.Errorf("unknown item got label %q", out[1].Label)
	}
}
