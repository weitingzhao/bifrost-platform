package evalreadings

import (
	"context"
	"fmt"
	"sort"
	"strings"
	"time"
)

// LedgerWaitDefinitionVersion is the version of ledger_wait_cycles and
// ledger_waits_unowned.
const LedgerWaitDefinitionVersion = "1"

// LedgerWaitState is the ledger's waits as they stood at an instant: the
// groups of open items waiting on one another round a cycle, and the open
// items waiting on words alone (waiting_on with no wait and no request).
type LedgerWaitState struct {
	Cycles  [][]string
	Unowned []string
}

// LedgerWaits reads the ledger's waits at an instant.
type LedgerWaits func(ctx context.Context, at time.Time) (LedgerWaitState, error)

// ledgerWaitReadings: ledger_wait_cycles, the item cycles, and
// ledger_waits_unowned, the waits nothing will end, in all and by line, as
// the ledger stood at the window's end. Each entry's newest version written
// before then is read, so a closed window reads the same whenever it is
// asked. A read that fails leaves both unmeasured, not 0.
func (s ledgerSource) ledgerWaitReadings(w Window) []Reading {
	d := def("ledger entries, each one's newest version written before the window's end, through ledger.Routes.StructureAt (api/internal/ledger/structure.go waitGraph and waits_unowned)",
		"state at the window's end, not a count over it. ledger_wait_cycles: groups of open items (not dropped, not handed over) waiting on one another round a cycle by wait.on and delivered_by; the note lists them. ledger_waits_unowned: open items with waiting_on but no wait and no request; one row in all and one per line that has any (labels.line, the id's line)")
	d.Version, d.Code = LedgerWaitDefinitionVersion, "api/internal/evalreadings/ledgerwaits.go"
	unmeasured := func(note string) []Reading {
		return []Reading{
			finish(Reading{Name: "ledger_wait_cycles", Unit: "count", Window: w, Definition: d, Note: note}, false),
			finish(Reading{Name: "ledger_waits_unowned", Unit: "count", Window: w, Definition: d, Note: note}, false),
		}
	}
	if s.ledgerWaits == nil {
		return unmeasured("the ledger is not wired to this readout")
	}
	ctx := s.ctx
	if ctx == nil {
		ctx = context.Background()
	}
	st, err := s.ledgerWaits(ctx, w.To)
	if err != nil {
		return unmeasured("ledger not read: " + err.Error())
	}
	cycles := make([]string, 0, len(st.Cycles))
	for _, c := range st.Cycles {
		cycles = append(cycles, strings.Join(c, " -> "))
	}
	cyc := finish(Reading{Name: "ledger_wait_cycles", Value: count(len(st.Cycles)), Unit: "count", Samples: len(st.Cycles), Window: w, Definition: d,
		Note: strings.Join(cycles, "; ")}, false)
	measuredZero(&cyc)
	out := []Reading{cyc}
	byLine := map[string][]string{}
	for _, id := range st.Unowned {
		line, _, _ := strings.Cut(id, "/")
		byLine[line] = append(byLine[line], id)
	}
	all := finish(Reading{Name: "ledger_waits_unowned", Value: count(len(st.Unowned)), Unit: "count", Samples: len(st.Unowned), Window: w, Definition: d,
		Note: strings.Join(st.Unowned, ", ")}, false)
	measuredZero(&all)
	out = append(out, all)
	lines := make([]string, 0, len(byLine))
	for l := range byLine {
		lines = append(lines, l)
	}
	sort.Strings(lines)
	for _, l := range lines {
		ids := byLine[l]
		out = append(out, finish(Reading{Name: "ledger_waits_unowned", Labels: map[string]string{"line": l}, Value: count(len(ids)), Unit: "count",
			Samples: len(ids), Window: w, Definition: d, Note: fmt.Sprintf("%d: %s", len(ids), strings.Join(ids, ", "))}, false))
	}
	return out
}
