package ibgateway

import "testing"

// sdk-audit's trial, 2026-12-11 (m_01M9K2RJQ4): the status said a slot was
// disconnected and not why; the gateway's log said it had no route to its host.
func TestConnectTroubleSaysWhyWithoutTheLine(t *testing.T) {
	got := connectTrouble("2026-12-11 17:31:59,340 x [WARNING] Connect failed slot=secondary cid=72: [Errno 111] Connect call failed ('10.0.0.9', 7496)\n" +
		"2026-12-11 17:34:29,347 x [WARNING] Connect failed slot=secondary cid=72: [Errno 113] Connect call failed ('10.0.0.9', 7496)\n" +
		"2026-12-11 17:34:30,347 x [WARNING] Connect failed slot=host cid=70: Error 1100 for U0000000\n" +
		"2026-12-11 17:34:31,347 x [INFO] connected slot=other\n")
	want := map[string]string{
		"secondary": "still trying to connect: no route to its host (errno 113)",
		"host":      "still trying to connect: the gateway's log says why",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: got %q, want %q", k, got[k], v)
		}
	}
}

// With every slot connected the log is not read; a slot that has a detail
// keeps it.
func TestExplainSlotsOnlyASlotThatIsDown(t *testing.T) {
	s := &Service{cluster: nil}
	s.explainSlots(t.Context(), []SlotStatus{{Slot: "host", Connected: true}})
	s.explainSlots(t.Context(), []SlotStatus{{Slot: "host"}})
}
