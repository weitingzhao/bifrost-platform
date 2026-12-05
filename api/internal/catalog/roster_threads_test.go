package catalog

import (
	"reflect"
	"testing"
)

// Origin: task m_01M92N7S937BYQA8BFS4WAXH5P, 2026-12-05: the mailbox follows
// a seat across sessions by reading the roster's old versions; a row names
// its thread only while a session sits it and its visit has not ended.
func TestRosterThreadsAreTheRowsSatNow(t *testing.T) {
	raw := []byte(`seats:
  - {id: 11-station, session: local_f6f0f02b-092c-4c76-b68d-57f5b4c1a7f0}
  - {id: 2-lineage, session: null}
  - {id: 6-compute, session: 0b1c2d3e-0000-4000-8000-000000000001}
temporary:
  - {id: ui-sub, session: local_aa, ended: null}
  - {id: codex-r1, session: local_bb, ended: "2026-11-22T14:35:40Z"}
outside_seats:
  - {id: chief-of-staff, session: local_cc}
`)
	got, err := RosterThreads(raw)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"11-station":     "thread:local_f6f0f02b-092c-4c76-b68d-57f5b4c1a7f0",
		"6-compute":      "thread:0b1c2d3e-0000-4000-8000-000000000001",
		"ui-sub":         "thread:local_aa",
		"chief-of-staff": "thread:local_cc",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("RosterThreads = %v, want %v", got, want)
	}
}
