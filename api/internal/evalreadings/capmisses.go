package evalreadings

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// CapMissDefinitionVersion is capability_misses' version.
// 2: counted from 12-08 (the MCP that posts every miss reached PROD 12-06
// 14:35 CT); the station's probe queries are left out.
// 3 (12-07): by harness and line, the domain of the seat the asking session
// sits (no_seat when the roster has none), so the station page says which
// line could not find what (8-6-station-brief, task m_01M97AE8MR).
const CapMissDefinitionVersion = "3"

// capMissNoSeat is the line of a miss whose session the roster seats nowhere.
const capMissNoSeat = "no_seat"

// capMissType is the event a find_capability search that found nothing
// records (agentrt/capmiss.Type).
const capMissType = "capability_missed"

// capMissSince is the second whole Chicago day after the MCP that posts the
// misses reached PROD (e070d05c0 in 145b40fc, 12-06 14:35 CT): before it the
// write gate dropped them, and sessions take a day to restart their MCP. A
// window starting earlier is unmeasured, not 0.
var capMissSince = time.Date(2026, 12, 8, 6, 0, 0, 0, time.UTC)

// capMissProbes are the query prefixes of the station's own probes of the
// route (events 376934 and 378580); they are not a capability someone missed.
var capMissProbes = []string{"station probe", "zzstation-"}

func capMissProbe(q string) bool {
	q = strings.ToLower(strings.TrimSpace(q))
	for _, p := range capMissProbes {
		if strings.HasPrefix(q, p) {
			return true
		}
	}
	return false
}

// capMissReadings: capability_misses, the find_capability searches in the
// window that found neither a tool nor a directory row, by harness and the
// line of the asking session (its seat's domain; no_seat). The
// query text stays on the event ledger, not in the reading. Every miss the
// MCP posts is kept, so none in the window is a measured 0.
func (s ledgerSource) capMissReadings(w Window) ([]Reading, error) {
	const name = "capability_misses"
	d := def("event ledger "+capMissType+" (POST /api/v1/agentrt/capability-misses, written by the MCP's find_capability when a search returns no tool and no directory row; agentrt/capmiss)",
		"events in the window, by harness (labels.harness, unknown when the MCP sent none) and line (labels.line: the seat roster's domain for the session the MCP sent, else the event's actor thread; no_seat when the roster seats it nowhere), leaving out the station's probes (query starting with "+strings.Join(capMissProbes, " or ")+"); counted from "+capMissSince.Format(time.RFC3339)+"; the query text is read on the event ledger, not here")
	d.Version, d.Code = CapMissDefinitionVersion, "api/internal/evalreadings/capmisses.go"
	if w.From.Before(capMissSince) {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "misses are recorded from " + capMissSince.Format(time.RFC3339) + "; this window starts earlier"}, false)}, nil
	}
	rows, err := s.ofType(capMissType, w.From, w.To)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", capMissType, err)
	}
	type key struct{ harness, line string }
	by := map[key]int{}
	for _, r := range rows {
		if capMissProbe(str(r.Body, "query")) {
			continue
		}
		h := strings.TrimSpace(str(r.Body, "harness"))
		if h == "" {
			h = lineUnknown
		}
		session := strings.TrimSpace(str(r.Body, "session"))
		if session == "" {
			session = r.Actor
		}
		l := s.domain(session)
		if l == lineUnknown {
			l = capMissNoSeat
		}
		by[key{h, l}]++
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: "no search found nothing in the window"}, false)
		measuredZero(&r)
		return []Reading{r}, nil
	}
	ks := make([]key, 0, len(by))
	for k := range by {
		ks = append(ks, k)
	}
	sort.Slice(ks, func(i, j int) bool {
		if ks[i].harness != ks[j].harness {
			return ks[i].harness < ks[j].harness
		}
		return ks[i].line < ks[j].line
	})
	out := make([]Reading, 0, len(ks))
	for _, k := range ks {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"harness": k.harness, "line": k.line}, Value: count(by[k]), Unit: "count",
			Samples: by[k], Window: w, Definition: d}, false))
	}
	return out, nil
}
