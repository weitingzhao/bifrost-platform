package evalreadings

import (
	"context"
	"strings"
	"testing"
	"time"
)

// Until the roster's successions are read, a reading by seat has no value and
// the readout is partial (2026-12-10 04:36 CT: audit_conclusions read none of
// three conclusions, and said ok).
func TestNoValueBySeatUntilTheSuccessionsAreRead(t *testing.T) {
	w := ClosedWindow(time.Now(), 1)
	prom := func(_ context.Context, expr string) ([]Sample, error) {
		if strings.Contains(expr, "mcp_session_calls_total") {
			return []Sample{{Labels: map[string]string{"session": "local_a"}, Value: 3}, {Labels: map[string]string{"session": "local_b"}, Value: 2}}, nil
		}
		return nil, nil
	}
	read := false
	lk := Lookups{
		SeatsRead: func() bool { return read },
		DomainOf: func(s string) string {
			if s == "local_a" {
				return "audit"
			}
			return ""
		},
	}
	of := func() (rows []Reading, complete bool) {
		list, complete, err := computeTracked(context.Background(), nil, prom, lk, w)
		if err != nil {
			t.Fatal(err)
		}
		for _, r := range list {
			if r.Name == "mcp_line_calls" {
				rows = append(rows, r)
			}
		}
		return rows, complete
	}
	rows, complete := of()
	if complete || len(rows) != 1 || rows[0].Value != nil || rows[0].Status != StatusTooFew || rows[0].Labels != nil || rows[0].Note != seatsUnread {
		t.Fatalf("not read: complete %v, rows %+v", complete, rows)
	}
	read = true
	rows, complete = of()
	if !complete || len(rows) != 2 || rows[0].Value == nil {
		t.Fatalf("read: complete %v, rows %+v", complete, rows)
	}
}

// Every reading that puts a session on a seat loses its value; the others and
// the unmeasured ones stay as they are.
func TestWithoutSeatsKeepsTheOthers(t *testing.T) {
	w := ClosedWindow(time.Now(), 1)
	audit := (ledgerSource{
		auditors:         func() []string { return []string{"thread:local_now"} },
		auditConclusions: func([]string, time.Time) ([]auditConclusionRow, error) { return nil, nil },
	}).auditConclusionReadings(w)
	if len(audit) != 1 || audit[0].Value == nil {
		t.Fatalf("a window with no conclusion is a measured 0: %+v", audit)
	}
	ood := (ledgerSource{}).outOfDomainReadings(w) // unmeasured: nothing is lent
	plain := finish(Reading{Name: "owner_actions", Unit: "count", Value: count(4), Samples: 4, Window: w, Definition: def("x", "y")}, false)
	line := finish(Reading{Name: "line_guard_blocks", Unit: "count", Value: count(4), Samples: 4, Window: w, Definition: lineDef("x", "y")}, false)
	got := withoutSeats(context.Background(), append(append(audit, ood...), plain, line))
	for _, r := range got {
		switch {
		case r.Name == "owner_actions":
			if r.Value == nil {
				t.Error("owner_actions goes by no seat and lost its value")
			}
		case strings.HasPrefix(r.Name, "line_out_of_domain"):
			if r.Status != StatusUnmeasured || !r.Definition.bySeat {
				t.Errorf("%s: %+v", r.Name, r)
			}
		default:
			if r.Value != nil || r.Status != StatusTooFew {
				t.Errorf("%s kept a value: %+v", r.Name, r)
			}
		}
	}
	if len(got) != len(ood)+3 {
		t.Errorf("%d rows", len(got))
	}
}
