package evalreadings

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// CapMissDefinitionVersion is capability_misses' version.
const CapMissDefinitionVersion = "1"

// capMissType is the event a find_capability search that found nothing
// records (agentrt/capmiss.Type).
const capMissType = "capability_missed"

// capMissSince is the first whole Chicago day after the route that records
// the misses opened (agentrt/capmiss, migration 0061, 12-04); a window
// starting earlier is unmeasured, not 0.
var capMissSince = time.Date(2026, 12, 5, 6, 0, 0, 0, time.UTC)

// capMissReadings: capability_misses, the find_capability searches in the
// window that found neither a tool nor a directory row, by harness. The
// query text stays on the event ledger, not in the reading. Every miss the
// MCP posts is kept, so none in the window is a measured 0.
func (s ledgerSource) capMissReadings(w Window) ([]Reading, error) {
	const name = "capability_misses"
	d := def("event ledger "+capMissType+" (POST /api/v1/agentrt/capability-misses, written by the MCP's find_capability when a search returns no tool and no directory row; agentrt/capmiss)",
		"events in the window, by harness (labels.harness, unknown when the MCP sent none); the query text is read on the event ledger, not here")
	d.Version, d.Code = CapMissDefinitionVersion, "api/internal/evalreadings/capmisses.go"
	if w.From.Before(capMissSince) {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "misses are recorded from " + capMissSince.Format(time.RFC3339) + "; this window starts earlier"}, false)}, nil
	}
	rows, err := s.ofType(capMissType, w.From, w.To)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", capMissType, err)
	}
	by := map[string]int{}
	for _, r := range rows {
		h := strings.TrimSpace(str(r.Body, "harness"))
		if h == "" {
			h = lineUnknown
		}
		by[h]++
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: "no search found nothing in the window"}, false)
		measuredZero(&r)
		return []Reading{r}, nil
	}
	hs := make([]string, 0, len(by))
	for h := range by {
		hs = append(hs, h)
	}
	sort.Strings(hs)
	out := make([]Reading, 0, len(hs))
	for _, h := range hs {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"harness": h}, Value: count(by[h]), Unit: "count",
			Samples: by[h], Window: w, Definition: d}, false))
	}
	return out, nil
}
