package evalreadings

import (
	"fmt"
	"time"
)

// The ui stable pin's readings (R0E, verification/agentrt/uicheck): how often
// bifrost-ui's stable pin moved, how often a ui commit was kept off it, and
// how long a ui main head took to reach the pin. Together they answer R0E's
// s7, whether a console red in the window came from ui moving: a ui commit
// that would have turned the console red is a block here, not a red console.
//
// Origin: R0E s7 could not be read on 2026-12-02: the pin's moves and blocks
// were only written to the controller's log. The loop now writes
// ci.uistable.moved and ci.uistable.blocked (bus/registry rocket.yaml).

// UIStableDefinitionVersion is the ui stable readings' own version.
const UIStableDefinitionVersion = "1"

// uiStableLagMinSamples is the fewest moves the lag median is given from. ui's
// main moves a few times a day, so a 7-day window (s7's) seldom reaches the
// readout's usual floor of 10; below 5 one move shifts the median too far.
const uiStableLagMinSamples = 5

const (
	uiStableMoved   = "ci.uistable.moved"
	uiStableBlocked = "ci.uistable.blocked"
)

// uiStableReadings: ui_stable_moves and ui_stable_blocks count the events
// whose own time (moved_at, blocked_at) is in the window;
// ui_stable_lag_p50_seconds is the median of moved_at - head_seen_at over the
// window's moves that carry head_seen_at (the time the loop first started a
// check of the head, within a minute of it reaching ui's main). The counts
// are unmeasured while the ledger holds neither event up to the window's end
// (the loop did not write them yet); after that an empty window is a measured
// 0.
func (s ledgerSource) uiStableReadings(w Window) ([]Reading, error) {
	d := func(src, rule string) Definition {
		x := def(src, rule)
		x.Version = UIStableDefinitionVersion
		return x
	}
	movesDef := d("event ledger "+uiStableMoved+" (one per move of the pin, the controller's ui check loop)", "events with moved_at in the window")
	blocksDef := d("event ledger "+uiStableBlocked+" (one per ui commit kept off the pin)", "events with blocked_at in the window")
	lagDef := d("event ledger "+uiStableMoved, "median over the window's moves of moved_at - head_seen_at (the loop's first check of the ui head)")
	if s.ofType == nil {
		note := "the event ledger is not readable on this platform"
		return []Reading{
			finish(Reading{Name: "ui_stable_moves", Unit: "count", Window: w, Definition: movesDef, Note: note}, false),
			finish(Reading{Name: "ui_stable_blocks", Unit: "count", Window: w, Definition: blocksDef, Note: note}, false),
			finish(Reading{Name: "ui_stable_lag_p50_seconds", Unit: "seconds", MinSamples: uiStableLagMinSamples, Window: w, Definition: lagDef, Note: note}, true),
		}, nil
	}
	// Every event up to the window's end: the events are few (a few a day),
	// and whether any was ever written decides unmeasured against 0.
	moved, err := s.ofType(uiStableMoved, time.Time{}, w.To)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", uiStableMoved, err)
	}
	blocked, err := s.ofType(uiStableBlocked, time.Time{}, w.To)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", uiStableBlocked, err)
	}
	written := len(moved)+len(blocked) > 0
	moves := 0
	var lags []float64
	for _, r := range moved {
		at, ok := instant(r.Body, "moved_at")
		if !ok || !in(at, w) {
			continue
		}
		moves++
		if seen, ok := instant(r.Body, "head_seen_at"); ok && !seen.After(at) {
			lags = append(lags, at.Sub(seen).Seconds())
		}
	}
	blocks := 0
	for _, r := range blocked {
		if at, ok := instant(r.Body, "blocked_at"); ok && in(at, w) {
			blocks++
		}
	}
	movesR := finish(Reading{Name: "ui_stable_moves", Value: count(moves), Unit: "count", Samples: moves, Window: w, Definition: movesDef}, false)
	blocksR := finish(Reading{Name: "ui_stable_blocks", Value: count(blocks), Unit: "count", Samples: blocks, Window: w, Definition: blocksDef}, false)
	lagR := finish(Reading{Name: "ui_stable_lag_p50_seconds", Value: median(lags), Unit: "seconds", Samples: len(lags), MinSamples: uiStableLagMinSamples, Window: w, Definition: lagDef}, true)
	if written {
		measuredZero(&movesR)
		measuredZero(&blocksR)
	} else {
		note := "the ledger holds no " + uiStableMoved + " or " + uiStableBlocked + " up to the window's end: the ui check loop did not write them yet"
		movesR.Note, blocksR.Note, lagR.Note = note, note, note
	}
	return []Reading{movesR, blocksR, lagR}, nil
}
