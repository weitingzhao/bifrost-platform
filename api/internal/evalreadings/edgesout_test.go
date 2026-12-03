package evalreadings

import (
	"context"
	"testing"

	"github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"
)

// Origin: 2026-12-03, the map line's workforce read lends a slot for the
// edges between domains (catalog.WorkforceInputs.Edges) and asked for one
// function to fill it. Without an event log it answers an error, which the
// workforce read lists in its notes, not an empty edges object.
func TestWorkforceEdgesWithoutEventLog(t *testing.T) {
	for _, db := range []func() eventlog.DB{nil, func() eventlog.DB { return nil }} {
		raw, at, err := WorkforceEdges(db, Lookups{})(context.Background())
		if err == nil || raw != nil || !at.IsZero() {
			t.Fatalf("no event log: %s %v %v", raw, at, err)
		}
	}
}
