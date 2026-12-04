package server

import (
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/catalog"
)

// Origin: 2026-12-04, LANE-COMPUTE: the thread list names each session's
// billing account from the seat roster. Two seats sitting one session with
// one account give it; a liaison seat and a session two rows disagree on
// give none. Control: a plain row gives its account.
func TestSeatAccountsByRosterSession(t *testing.T) {
	got := seatAccounts([]catalog.Seat{
		{Seat: "company-coordinator", Thread: "thread:local_a", Account: "claude@macpro"},
		{Seat: "8-1-duty", Thread: "thread:local_a", Account: "claude@macpro"},
		{Seat: "7-payload", Thread: "thread:local_b", Via: "liaison", Account: "claude@mini-01"},
		{Seat: "x", Thread: "thread:local_c", Account: "claude@macpro"},
		{Seat: "y", Thread: "thread:local_c", Account: "claude@mini-02"},
		{Seat: "codex", Thread: "thread:01a23a6d-35b3-7d13-a19c-6bda729fdfba", Account: "codex@macpro"},
		{Seat: "run", Thread: "codex-compute-charter-r1", Account: "codex@macpro"},
	})
	want := map[string]string{"local_a": "claude@macpro", "01a23a6d-35b3-7d13-a19c-6bda729fdfba": "codex@macpro"}
	if len(got) != len(want) {
		t.Fatalf("%v", got)
	}
	for k, v := range want {
		if got[k] != v {
			t.Fatalf("%s: %q in %v", k, got[k], got)
		}
	}
}
