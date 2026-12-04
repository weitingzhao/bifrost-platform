package agentthreads

import "testing"

// Origin: 2026-12-04, LANE-COMPUTE: the thread list names each session's
// billing account from the seat roster. Two seats sitting one session with
// one account give it; a liaison seat and a session two rows disagree on
// give none. Control: a plain row gives its account.
func TestSeatAccountsByRosterSession(t *testing.T) {
	got := AccountsBySession([]SeatRow{
		{Thread: "thread:local_a", Account: "claude@macpro"},
		{Thread: "thread:local_a", Account: "claude@macpro"},
		{Thread: "thread:local_b", Liaison: true, Account: "claude@mini-01"},
		{Thread: "thread:local_c", Account: "claude@macpro"},
		{Thread: "thread:local_c", Account: "claude@mini-02"},
		{Thread: "thread:01a23a6d-35b3-7d13-a19c-6bda729fdfba", Account: "codex@macpro"},
		{Thread: "codex-compute-charter-r1", Account: "codex@macpro"},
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

// Audit 2026-12-04: Codex runs started from a Claude thread inherit its sidebar id
// and read the Claude account (7 sessions read claude@macpro).
func TestAccountOfSkipsAnotherHarnessAccount(t *testing.T) {
	accounts := map[string]string{
		"local_claude": "claude@macpro",
		"codex-seat":   "codex@macpro",
	}
	cases := []struct {
		name string
		t    Thread
		want string
	}{
		{"claude under its sidebar", Thread{Vendor: "claude", Thread: "s1", Sidebar: "local_claude"}, "claude@macpro"},
		{"codex under a claude sidebar", Thread{Vendor: "codex", Thread: "c1", Sidebar: "local_claude"}, ""},
		{"codex seat by its own id", Thread{Vendor: "codex", Thread: "codex-seat", Sidebar: "local_claude"}, "codex@macpro"},
		{"own id before sidebar", Thread{Vendor: "codex", Session: "codex-seat", Sidebar: "local_claude"}, "codex@macpro"},
	}
	for _, c := range cases {
		if got := accountOf(accounts, c.t); got != c.want {
			t.Errorf("%s: accountOf = %q, want %q", c.name, got, c.want)
		}
	}
}
