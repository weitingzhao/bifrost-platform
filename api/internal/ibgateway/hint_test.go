package ibgateway

import (
	"strings"
	"testing"
)

// The no-client-id hint names the ids the slots' heartbeats report, not a
// copy of them in the source (hard-coded facts paydown, 2026-12-06).
func TestNoClientIDHintNamesTheSlotsClientIDs(t *testing.T) {
	got := withSlotClientIDs(noClientIDHint, []SlotStatus{{Slot: "host", ClientID: 41}, {Slot: "secondary", ClientID: 43}, {Slot: "spare"}})
	if !strings.Contains(got, "(41, 43)") {
		t.Fatalf("hint does not name the slots' client ids: %q", got)
	}
	if got := withSlotClientIDs(noClientIDHint, nil); got != noClientIDHint {
		t.Fatalf("with no slot read the hint stays as it is, got %q", got)
	}
	if got := withSlotClientIDs("other hint", []SlotStatus{{ClientID: 41}}); got != "other hint" {
		t.Fatalf("another hint is left alone, got %q", got)
	}
}
