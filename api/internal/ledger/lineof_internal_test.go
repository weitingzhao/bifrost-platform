package ledger

import (
	"strings"
	"testing"
)

// 2026-12-05: a temporary seat writing its first item on STG left out line
// (the progress-blocks example has none) and was refused "line "" is not a
// seat id", though the id already names the line.
func TestLineOfTakesTheLineFromTheIDWhenNoneIsSent(t *testing.T) {
	for _, c := range []struct{ line, id, want string }{
		{"", "10-cockpit/I90", "10-cockpit"},
		{"", "3-4-verify-release-ci/S2", "3-4-verify-release-ci"},
		{"5-approvals", "5-approvals/I1", "5-approvals"},
		// A line sent is kept as sent; check then refuses the mismatch.
		{"5-approvals", "10-cockpit/I1", "5-approvals"},
		{"", "I90", ""},
	} {
		if got := lineOf(Entry{Line: c.line, ID: c.id}); got != c.want {
			t.Errorf("lineOf(%q, %q) = %q, want %q", c.line, c.id, got, c.want)
		}
	}
	// Positive control: with the line taken from the id the entry passes the
	// line check that refused it before.
	e := Entry{ID: "10-cockpit/I90", Kind: "item", Title: "t"}
	if err := e.check(); err == nil || !strings.Contains(err.Error(), "is not a seat id") {
		t.Fatalf("an entry without line: check = %v, want the seat id refusal; the control is void", err)
	}
	e.Line = lineOf(e)
	if err := e.check(); err != nil && strings.Contains(err.Error(), "is not a seat id") {
		t.Fatalf("line from id still refused: %v", err)
	}
}
