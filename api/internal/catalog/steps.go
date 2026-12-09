package catalog

import (
	"encoding/json"
	"log/slog"
	"time"
)

// What changed, and from what to what: each structure standard's value and
// each domain's size keeps its last changes, so a page that shows a problem
// can show that it moved (m_01M9E02Z63). The map reads main, so a step's
// commit is the main commit of the round that saw it. Record only.

const (
	keptStandardSteps = "capabilities-standard-steps"
	keptShapeSteps    = "shape-steps"
	maxSteps          = 20
)

// Step is one change of a value, oldest first in a list.
type Step[T comparable] struct {
	At     time.Time `json:"at"`
	Commit string    `json:"commit"`
	From   T         `json:"from"`
	To     T         `json:"to"`
}

// DomainSize is what a domain's step compares. PackageShare is in percent
// and is not compared: it moves with every package of another domain.
type DomainSize struct {
	Packages     int    `json:"packages"`
	PackageShare int    `json:"package_share"`
	Verdict      string `json:"verdict"`
}

// track is one value as last seen and its steps.
type track[T comparable] struct {
	Last  T         `json:"last"`
	Steps []Step[T] `json:"steps"`
}

// see takes the value of this round; same says whether it is no change.
func see[T comparable](kept map[string]track[T], id string, v T, same func(a, b T) bool, at time.Time, commit string) []Step[T] {
	t, had := kept[id]
	if had && !same(t.Last, v) {
		t.Steps = append(t.Steps, Step[T]{At: at, Commit: commit, From: t.Last, To: v})
		if n := len(t.Steps); n > maxSteps {
			t.Steps = t.Steps[n-maxSteps:]
		}
	}
	t.Last = v
	kept[id] = t
	return t.Steps
}

// The values on 2026-12-09 at main 5e7af298c, before the bus moved from
// foundation to coordination: that change may reach main before the first
// round that keeps steps. Read only while nothing is kept.
func standardSeed() map[string]track[int] {
	return map[string]track[int]{"S9": {Last: 1}, "S14": {Last: 39}}
}

func shapeSeed() map[string]track[DomainSize] {
	return map[string]track[DomainSize]{
		"foundation":   {Last: DomainSize{Packages: 89, PackageShare: 39, Verdict: "big"}},
		"coordination": {Last: DomainSize{Packages: 8, PackageShare: 4, Verdict: "ok"}},
	}
}

func readTracks[T comparable](k Kept, name string, seed map[string]track[T]) (map[string]track[T], bool) {
	raw, err := k.Read(name)
	if err != nil {
		slog.Warn("catalog: read steps", "name", name, "err", err)
		return nil, false // not read is not empty: writing now would lose the steps
	}
	if raw == nil {
		return seed, true
	}
	out := map[string]track[T]{}
	if err := json.Unmarshal(raw, &out); err != nil {
		slog.Warn("catalog: read steps", "name", name, "err", err)
		return nil, false
	}
	return out, true
}

func writeTracks[T comparable](k Kept, name string, t map[string]track[T]) {
	raw, err := json.Marshal(t)
	if err == nil {
		err = k.Write(name, raw)
	}
	if err != nil {
		slog.Warn("catalog: keep steps", "name", name, "err", err)
	}
}

// keepStandardSteps sets each row's steps; a row not measured this round
// keeps the steps it had and is no change.
func (s *Scanner) keepStandardSteps(rows []CapStandard, at time.Time, commit string) {
	kept, ok := readTracks(s.kept(), keptStandardSteps, standardSeed())
	if !ok {
		return
	}
	for i := range rows {
		r := &rows[i]
		if r.Measured && r.Value != nil {
			r.Steps = see(kept, r.ID, *r.Value, func(a, b int) bool { return a == b }, at, commit)
		} else {
			r.Steps = kept[r.ID].Steps
		}
	}
	writeTracks(s.kept(), keptStandardSteps, kept)
}

// keepShapeSteps sets each domain's steps.
func (s *Scanner) keepShapeSteps(sh *Shape, at time.Time, commit string) {
	if sh == nil || !sh.Measured {
		return
	}
	kept, ok := readTracks(s.kept(), keptShapeSteps, shapeSeed())
	if !ok {
		return
	}
	for i := range sh.Domains {
		d := &sh.Domains[i]
		v := DomainSize{Packages: d.Packages, PackageShare: percent(d.PackageShare), Verdict: d.Verdict}
		d.Steps = see(kept, d.ID, v, func(a, b DomainSize) bool { return a.Packages == b.Packages && a.Verdict == b.Verdict }, at, commit)
	}
	writeTracks(s.kept(), keptShapeSteps, kept)
}
