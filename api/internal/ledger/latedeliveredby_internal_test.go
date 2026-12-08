package ledger

import (
	"strings"
	"testing"
	"time"
)

// 5-approvals/I42: PROD 2026-12-06 21:15 CT, 10-cockpit/I44 was delivered
// and then given delivered_by 11-station/I76, not yet delivered, and read
// not delivered again.
func TestDeliveredByAddedToADeliveredItemIsRefused(t *testing.T) {
	at := time.Date(2026, 12, 7, 2, 0, 38, 0, time.UTC)
	latest := map[string]Version{"l/I1": {Entry: Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", DeliveredBy: []string{"m/I1"}}}}
	rt := Routes{recorded: map[string]recordedRow{"l/I1": {Delivery: Delivery{Delivered: true, DeliveredAt: &at}}}}
	row := rt.deliveredRow(t.Context(), "l/I1")
	late := Entry{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", DeliveredBy: []string{"m/I1", "m/I2"}}
	err := lateDeliveredBy(late, latest, row)
	if err == nil || !strings.Contains(err.Error(), "m/I2") || !strings.Contains(err.Error(), "l/I2") || strings.Contains(err.Error(), "m/I1,") {
		t.Fatalf("refusal = %v", err)
	}
	// The same delivered_by, fewer, or any other field: written.
	for _, e := range []Entry{
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t", DeliveredBy: []string{"m/I1"}, Text: "rewritten"},
		{ID: "l/I1", Line: "l", Kind: KindItem, Title: "t"},
	} {
		if err := lateDeliveredBy(e, latest, row); err != nil {
			t.Fatalf("%+v refused: %v", e, err)
		}
	}
	// Not delivered, no row, or a new item: written.
	if err := lateDeliveredBy(late, latest, &Delivery{}); err != nil {
		t.Fatal(err)
	}
	if err := lateDeliveredBy(late, latest, rt.deliveredRow(t.Context(), "l/I9")); err != nil {
		t.Fatal(err)
	}
	if err := lateDeliveredBy(Entry{ID: "l/I5", Kind: KindItem, DeliveredBy: []string{"m/I2"}}, latest, row); err != nil {
		t.Fatal(err)
	}
}
