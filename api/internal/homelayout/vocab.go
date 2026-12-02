// Package homelayout declares home_layout_saved, the event of the Ops home's
// city layout. The layout read and save are retired: nothing read them. The
// events already on the stream home:layout stay, and the type stays declared
// so the ledger's closed vocabulary still matches the database.
package homelayout

import "github.com/weitingzhao/bifrost-platform/api/internal/agentrt/eventlog"

// The ledger's names for a save.
const (
	Stream    = "home:layout"
	EventType = "home_layout_saved"
)

func init() {
	eventlog.Declare(eventlog.Vocabulary{
		Types: []string{EventType},
		Bodies: map[string][]eventlog.Field{EventType: {
			{Name: "artifact_id", Kind: eventlog.ID}, {Name: "size_bytes", Kind: eventlog.Int},
		}},
	})
}
