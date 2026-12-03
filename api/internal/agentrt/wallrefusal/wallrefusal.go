// Package wallrefusal declares the wall_refused event type and writes none.
// The approvals walls' refusals are counted by bus/wallrefusal
// (wall.request.refused, the wall_blocks reading); wall_refused stays
// declared because the event_type_closed constraint (migration 0059) lists it
// and rows of it may be kept.
package wallrefusal

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"

const eventType = "wall_refused"

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{eventType},
		Bodies: map[string][]eventlog.Field{eventType: {
			{Name: "wall", Kind: eventlog.Str},
			{Name: "detail", Kind: eventlog.Str, Optional: true},
		}},
	})
}
