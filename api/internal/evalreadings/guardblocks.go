package evalreadings

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// guardBlockedSince is the earliest blocked_at the ledger holds for every
// refusal. A row is placed by blocked_at, not by when it was posted: rows are
// posted in batches and a replay of a local log posts old refusals again.
// Zero means the producer does not write blocked_at yet: every window is
// unmeasured. A window starting before it is unmeasured too.
var guardBlockedSince = time.Date(2026, 11, 21, 17, 53, 7, 0, time.UTC)

// GuardBlocksDefinitionVersion is guard_blocks' own version. 2 also leaves out
// session "s" (决定 2026-11-30 #804).
const GuardBlocksDefinitionVersion = "2"

// selfTestSessions are sessions that mark preflight's own tests, not a
// session it refused: "-" from its unit tests, "s" from the governance
// check's gate self-test in older rows.
var selfTestSessions = map[string]bool{"": true, "-": true, "s": true}

// guardBlockReading: guard_blocks, the times in the window the agent guard
// (preflight.js) refused an agent session. A refusal posted twice counts once
// (same host, session, rule and blocked_at). The auto-mode classifier's
// refusals have no hook and are not here. The hosts counted are in the labels:
// a machine whose sender is not running is missing from the count.
// farFuture is the open end of a read by posting time.
var farFuture = time.Date(9999, 1, 1, 0, 0, 0, 0, time.UTC)

func (s ledgerSource) guardBlockReading(w Window) (Reading, error) {
	const name = "guard_blocks"
	d := def("event ledger guard.block.recorded (one per refusal by preflight.js, POST /api/v1/bus/guard-blocks)",
		"distinct (host, session, rule, blocked_at) with blocked_at in the window and session not \"-\" or \"s\" (self-tests); by rule in the labels")
	d.Version = GuardBlocksDefinitionVersion
	if guardBlockedSince.IsZero() {
		return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "the rows carry only the time they were posted, not the time of the refusal; the first ones were posted in one batch from a local log"}, false), nil
	}
	if w.From.Before(guardBlockedSince) {
		return finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "the ledger keeps refusal times only since " + guardBlockedSince.Format(time.RFC3339) + "; this window starts earlier"}, false), nil
	}
	blocks, err := s.guardBlocks(w)
	if err != nil {
		return Reading{}, err
	}
	byRule := map[string]int{}
	hosts := map[string]bool{}
	n := len(blocks)
	for _, b := range blocks {
		hosts[b.host] = true
		byRule[b.rule]++
	}
	var labels map[string]string
	if len(byRule) > 0 {
		labels = map[string]string{}
		rules := make([]string, 0, len(byRule))
		for k := range byRule {
			rules = append(rules, k)
		}
		sort.Strings(rules)
		parts := make([]string, 0, len(rules))
		for _, k := range rules {
			parts = append(parts, fmt.Sprintf("%s %d", k, byRule[k]))
		}
		labels["by_rule"] = strings.Join(parts, ", ")
		hs := make([]string, 0, len(hosts))
		for h := range hosts {
			hs = append(hs, h)
		}
		sort.Strings(hs)
		labels["hosts"] = strings.Join(hs, ", ")
	}
	r := finish(Reading{Name: name, Labels: labels, Value: count(n), Unit: "count", Samples: n, Window: w, Definition: d}, false)
	measuredZero(&r)
	return r, nil
}

type guardBlock struct{ host, session, rule string }

// guardBlocks are the window's refusals, deduplicated as guard_blocks counts
// them: self-test sessions left out, placed by blocked_at.
func (s ledgerSource) guardBlocks(w Window) ([]guardBlock, error) {
	// Rows are posted after the refusal: read every row posted from the
	// window's start on and place each by blocked_at.
	rows, err := s.ofType("guard.block.recorded", w.From, farFuture)
	if err != nil {
		return nil, fmt.Errorf("guard.block.recorded: %w", err)
	}
	seen := map[string]bool{}
	var out []guardBlock
	for _, r := range rows {
		if selfTestSessions[str(r.Body, "session")] {
			continue
		}
		at, ok := instant(r.Body, "blocked_at")
		if !ok || !in(at, w) {
			continue
		}
		key := strings.Join([]string{str(r.Body, "host"), str(r.Body, "session"), str(r.Body, "rule"), at.UTC().Format(time.RFC3339Nano)}, "|")
		if seen[key] {
			continue
		}
		seen[key] = true
		out = append(out, guardBlock{host: str(r.Body, "host"), session: str(r.Body, "session"), rule: str(r.Body, "rule")})
	}
	return out, nil
}

// lineGuardBlockReadings: line_guard_blocks, guard_blocks by the line of the
// refused session. A refusal names a Claude Code transcript id; the thread it
// belongs to comes from the owner_said facts (TranscriptThreads), the line from
// the roster (domainOf). A transcript with no thread there, or a thread with no
// domain, counts under unknown; the note says how many.
func (s ledgerSource) lineGuardBlockReadings(w Window) ([]Reading, error) {
	const name = "line_guard_blocks"
	d := lineDef("guard_blocks' refusals (guard.block.recorded) and owner_said's transcript-to-thread pairs",
		"refusals counted as guard_blocks counts them, by the roster domain of the refused transcript's thread; domain unknown (line no_seat) when the transcript names no thread in owner_said or the thread no domain")
	if guardBlockedSince.IsZero() || w.From.Before(guardBlockedSince) {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "the ledger keeps refusal times only since " + guardBlockedSince.Format(time.RFC3339) + "; this window starts earlier"}, false)}, nil
	}
	blocks, err := s.guardBlocks(w)
	if err != nil {
		return nil, err
	}
	threads := map[string]string{}
	if s.transcripts != nil {
		if threads, err = s.transcripts(); err != nil {
			return nil, fmt.Errorf("transcript threads: %w", err)
		}
	}
	by := map[string]int{}
	noThread := 0
	for _, b := range blocks {
		thread, ok := threads[b.session]
		if !ok {
			noThread++
		}
		by[s.domain(thread)]++
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d}, false)
		measuredZero(&r)
		return []Reading{r}, nil
	}
	note := ""
	if noThread > 0 {
		note = fmt.Sprintf("%d refusals name a transcript owner_said never paired with a thread; they are counted in the domain=unknown (line=no_seat) row", noThread)
	}
	out := make([]Reading, 0, len(by))
	for _, dom := range sortedKeys(by) {
		// labels.line repeats domain with unknown as no_seat, the station
		// page's word for every by-line reading (task m_01M97AE83T4ZE3QNDP4NTGZ0QJ).
		line := dom
		if line == lineUnknown {
			line = capMissNoSeat
		}
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": dom, "line": line}, Value: count(by[dom]), Unit: "count", Samples: by[dom], Window: w, Definition: d, Note: note}, false))
	}
	return out, nil
}
