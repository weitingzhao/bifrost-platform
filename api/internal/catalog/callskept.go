package catalog

import (
	"encoding/json"
	"log/slog"
	"slices"
	"time"
)

// keptRouteCalls is the last read of the routes' requests that answered. The
// read is heavy on a Prometheus that just started (33k series over the
// window, cold) and can pass the client's timeout for one scan round
// (2026-12-09 12:44 CT); that round shows the last counts with their time
// rather than no counts.
const keptRouteCalls = "capabilities-route-calls"

// callsKeptFor is how old the last counts may be and still stand in.
const callsKeptFor = 24 * time.Hour

type routeCallsKept struct {
	At time.Time `json:"at"`
	// Paths are the routes asked about: one not here was never counted, so
	// its absence from Counts is not 0.
	Paths  []string              `json:"paths"`
	Counts map[string]RouteCount `json:"counts"`
}

func (s *Scanner) keepRouteCalls(k routeCallsKept) {
	raw, err := json.Marshal(k)
	if err == nil {
		err = s.kept().Write(keptRouteCalls, raw)
	}
	if err != nil {
		slog.Warn("catalog: keep the routes' calls", "err", err)
	}
}

// lastRouteCalls is the kept read, when young enough.
func (s *Scanner) lastRouteCalls(now time.Time) (routeCallsKept, bool) {
	raw, err := s.kept().Read(keptRouteCalls)
	if err != nil || raw == nil {
		return routeCallsKept{}, false
	}
	var k routeCallsKept
	if json.Unmarshal(raw, &k) != nil || now.Sub(k.At) > callsKeptFor {
		return routeCallsKept{}, false
	}
	if k.Counts == nil {
		k.Counts = map[string]RouteCount{}
	}
	return k, true
}

// readRouteCalls sets the calls from this round's read, or from the last one
// that answered, or says why there are none.
func (s *Scanner) readRouteCalls(ci *capInputs, paths []string, read func() (map[string]RouteCount, error)) {
	now := s.now()
	counts, err := read()
	if err == nil {
		if counts == nil {
			counts = map[string]RouteCount{}
		}
		ci.Calls, ci.CallsAt = counts, now
		s.keepRouteCalls(routeCallsKept{At: now, Paths: paths, Counts: counts})
		return
	}
	ci.CallsWhy = "the request readings could not be read: " + err.Error()
	if k, ok := s.lastRouteCalls(now); ok {
		ci.Calls, ci.CallsAt, ci.CallsStale = k.Counts, k.At, ci.CallsWhy
		ci.CallsUnknown = map[string]bool{}
		for _, p := range paths {
			if !slices.Contains(k.Paths, p) {
				ci.CallsUnknown[p] = true
			}
		}
	}
}
