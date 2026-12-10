package ibgateway

import "testing"

// Origin: 2026-12-10: GET /plugins/ib-gateway/status answers without a login and
// relayed the whole account snapshot, balances and positions included.
func TestStatusCarriesOnlyTheSnapshotTime(t *testing.T) {
	for raw, want := range map[string]string{
		`{"updated_at":1700000000.5,"accounts_snapshot":[{"account_id":"DU1","summary":{"NetLiquidation":"1"}}]}`: `{"updated_at":1700000000.5}`,
		`{"accounts_snapshot":[{"account_id":"DU1"}]}`:                                                            "",
		"not json": "",
		"":         "",
	} {
		if got := snapshotTimeOnly(raw); got != want {
			t.Errorf("snapshotTimeOnly(%q) = %q, want %q", raw, got, want)
		}
	}
}
