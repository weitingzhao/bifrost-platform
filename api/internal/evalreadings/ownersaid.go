package evalreadings

import (
	"fmt"
	"sort"
	"strings"
	"time"
)

// ownerSaidSince is the first whole Chicago day after the platform began
// recording what the Owner types in the threads (owner_said); a window
// starting earlier is unmeasured, not 0.
var ownerSaidSince = time.Date(2026, 11, 26, 6, 0, 0, 0, time.UTC)

// ownerSaidLag is how long after a message is said its owner_said fact may
// still arrive (the Stop hook posts it when the turn ends, or on a later
// turn after the platform was unreachable).
const ownerSaidLag = 48 * time.Hour

// ownerThreadReadings: owner_thread_messages, the messages the Owner typed
// into agent threads in the window, by the roster domain of the thread. It
// is the Owner's work that owner_actions does not see (cards and platform
// questions only). A message with no thread, or a thread with no domain,
// counts under unknown.
func (s ledgerSource) ownerThreadReadings(w Window) ([]Reading, error) {
	const name = "owner_thread_messages"
	d := lineDef("owner_said facts (the Stop hook records each message the Owner types into a thread once, by message_id)",
		"messages whose said_at is in the window, one per message_id, by the roster domain of the message's thread (the transcript's thread from owner_said when the message names none); facts are read up to 48h after the window's end, so a message posted later than that is not counted")
	d.Code = "api/internal/evalreadings/ownersaid.go"
	if w.From.Before(ownerSaidSince) {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d,
			Note: "owner_said is recorded from " + ownerSaidSince.Format(time.RFC3339) + "; this window starts earlier"}, false)}, nil
	}
	if s.ofType == nil {
		return []Reading{finish(Reading{Name: name, Unit: "count", Window: w, Definition: d, Note: "the event ledger is not readable"}, false)}, nil
	}
	rows, err := s.ofType("owner_said", w.From, w.To.Add(ownerSaidLag))
	if err != nil {
		return nil, fmt.Errorf("owner_said: %w", err)
	}
	threads := map[string]string{}
	if s.transcripts != nil {
		if threads, err = s.transcripts(); err != nil {
			return nil, fmt.Errorf("transcript threads: %w", err)
		}
	}
	seen := map[string]bool{}
	by := map[string]int{}
	harness := map[string]int{}
	noThread := 0
	for _, r := range rows {
		at, ok := instant(r.Body, "said_at")
		id := str(r.Body, "message_id")
		if !ok || !in(at, w) || id == "" || seen[id] {
			continue
		}
		seen[id] = true
		thread := str(r.Body, "thread")
		if thread == "" {
			thread = threads[str(r.Body, "transcript")]
		}
		if thread == "" {
			noThread++
		}
		by[s.domain(thread)]++
		h := str(r.Body, "harness")
		if h == "" {
			h = "claude"
		}
		harness[h]++
	}
	if len(by) == 0 {
		r := finish(Reading{Name: name, Unit: "count", Window: w, Definition: d}, false)
		measuredZero(&r)
		return []Reading{r}, nil
	}
	hs := make([]string, 0, len(harness))
	for _, h := range sortedKeys(harness) {
		hs = append(hs, fmt.Sprintf("%s %d", h, harness[h]))
	}
	note := fmt.Sprintf("%d messages in all; by harness: %s", len(seen), strings.Join(hs, ", "))
	if noThread > 0 {
		note += fmt.Sprintf("; %d name no thread and are under unknown", noThread)
	}
	doms := sortedKeys(by)
	sort.Strings(doms)
	out := make([]Reading, 0, len(doms))
	for _, dom := range doms {
		out = append(out, finish(Reading{Name: name, Labels: map[string]string{"domain": dom}, Value: count(by[dom]), Unit: "count",
			Samples: by[dom], Window: w, Definition: d, Note: note}, false))
	}
	return out, nil
}
